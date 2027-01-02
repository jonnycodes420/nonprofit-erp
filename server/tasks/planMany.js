// server/tasks/planMany.js · FIX-209. PLANNING FOR MANY PEOPLE SAVES EVERY STEP AND ITS UNDO, OR NOTHING.
//
// POST /threads/plan, for a selection: "Call these twenty lapsed donors" in one request, from Reports and the Donors
// list. Each step was saved by itself and only the answer said which, so a stop at the 60th left 60 calls with no Undo,
// and any error at all was told as "already had an open step". Now the press is one transaction, at most 200 people,
// with its line and Undo in Recent changes (writeEffects) saved in it.
//
// A person who ALREADY has an open step is SKIPPED and REPORTED, never overwritten: a commitment already made outranks
// a plan being drawn up. The one-open index is the arbiter under a race (openThreadTx answers nothing for a loser).
"use strict";
const { newId } = require("../shared/newId");
const WE = require("../effects/writeEffects");

const MAX = 200, KIND = "calls";

function handler({ OU, queryTx, runTx, withTransaction, actor, orgToday, orgTz, openThreadTx, threadShapeMod }) {
  return async (req, res) => {
    const { orgId, userId } = req.user;
    const ids = Array.isArray(req.body?.donorIds) ? [...new Set(req.body.donorIds.map(String).filter(Boolean))] : [];
    if (!ids.length) return res.status(400).json({ error: "donorIds must be a non-empty array" });
    if (ids.length > MAX) return res.status(400).json({ error: `At most ${MAX} donors at a time` });

    const shape = await threadShapeMod();
    const label = shape.sanitizeStepLabel(req.body?.label);
    if (!label) return res.status(400).json({ error: "A next step needs a label, say what you are going to do." });
    const due = String(req.body?.due || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return res.status(400).json({ error: "due must be a date (YYYY-MM-DD)" });

    const today = orgToday(await orgTz(orgId));                          // ORG_TZ_SEAM_OK
    const { user } = await OU.orgUser(orgId, userId, { allowInactive: true });
    const userName = (user && user.name) || "";
    // Org-scoped up front: an id from another org is not found, never planted.
    const donors = await require("../donors/peopleHere").peopleHere(orgId, ids);
    const byId = new Map(donors.map(d => [d.id, d]));
    const step = { type: shape.nextStepTypeForLabel(label), label, due, time: null };
    const batchId = newId("cls"), noun = /^call$/i.test(label.trim()) ? "call" : "follow-up", many = n => `Planned ${n} ${noun}${n === 1 ? "" : "s"}`;

    let here = new Set();
    const { opened, undo } = await withTransaction(async client => {
      const opened = new Map();
      here = await require("../erasure/refused").stillHere(client, orgId, donors.map(d => d.id));   // FIX-283
      // In id order, so two presses over the same people wait for each other instead of deadlocking.
      for (const d of donors.filter(d => here.has(d.id)).sort((a, b) => (a.id < b.id ? -1 : 1))) {
        const t = await openThreadTx(client, { orgId, donorId: d.id, step, openedOn: today, ownerId: d.assigned_to || userId,
          ownerName: d.assigned_to ? d.assigned_to_name : userName, actorId: userId, actorName: userName });
        if (t) opened.set(d.id, t.id);
      }
      if (!opened.size) return { opened, undo: null };
      const threadIds = [...opened.values()];
      const undo = { path: "/report-people/calls/undo", body: { batchId, threadIds } };
      await WE.begin(WE.onClient(client, queryTx, runTx), { orgId, kind: KIND, id: batchId, who: actor(req),
        sentence: `${many(opened.size)}.`, undo: { ...undo, saved: { threadIds, label, due, noun } } });
      return { opened, undo };
    });

    const planned = [], skipped = [];
    for (const id of ids) {
      const d = byId.get(id);
      if (!d) skipped.push({ donorId: id, reason: "not_found" });
      else if (!here.has(id)) skipped.push({ donorId: id, reason: "erased" });   // the answer says so (middleware/erasedGuard.js)
      else if (opened.has(id)) planned.push({ donorId: id, donorName: d.name, threadId: opened.get(id) });
      else skipped.push({ donorId: id, donorName: d.name, reason: "already_open" });
    }
    const alreadyOpen = skipped.filter(s => s.reason === "already_open").length, gone = skipped.filter(s => s.reason === "not_found").length;
    require("../erasure/refused").saved(req, here);
    res.status(201).json({ planned: planned.length, skipped: skipped.length, alreadyOpen, details: { planned, skipped }, undo,
      sentence: `${many(planned.length)}${alreadyOpen ? `; ${alreadyOpen} already had an open step and kept it` : ""}${gone ? `; ${gone} ${gone === 1 ? "is" : "are"} no longer on file` : ""}.` });
  };
}

module.exports = { handler };
