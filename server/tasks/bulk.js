// server/tasks/bulk.js · TASKS-2, FIX-209. MANY TASKS AT ONCE: REASSIGN, MOVE A DAY, MARK DONE, OR DELETE.
//
// A next step or a grant deadline changes through its own record (FIX-31); one that cannot is SKIPPED and named, never
// half-done. Deleting puts each task in the trash, which Recent changes already lists.
//
// FIX-209: what each task said before was only in the answer, so a stop or a lost answer lost it, and pressing again took
// the new date for the old one. It is saved now, with the Undo, before the first task changes (one write_effects line):
//   · a task already at that day, that owner or done is left out: nothing of it changes;
//   · the line says "Started moving 200 tasks to Mar 1, 2027." and, once done, "Moved 200 tasks to Mar 1, 2027.";
//   · Mark done adds each task to the saved list just before finishing it, so Undo never opens one it did not reach;
//   · Undo changes a task only while it still says what the press set. One changed since stays, and is counted.
// It is not one transaction: linkedTaskChange opens its own on a second connection and would wait for this one for ever.
"use strict";
const { newId } = require("../shared/newId");
const WE = require("../effects/writeEffects");
const SEES = require("../auth/ownerSees");   // FIX-253
const REPEAT = require("./repeat"), TPAIR = require("../thanks/thankPair");

const KIND = "tasks_bulk", DAY = /^\d{4}-\d{2}-\d{2}$/;
const ACTIONS = ["reassign", "move", "done", "undone", "delete", "restore"];
const WORDS = { move: ["Moved", "Started moving"], reassign: ["Reassigned", "Started reassigning"], done: ["Marked", "Started marking"] };
const tasks = n => `${Number(n).toLocaleString("en-US")} ${n === 1 ? "task" : "tasks"}`;
const line = (action, n, to, started = false) => `${WORDS[action][started ? 1 : 0]} ${tasks(n)}${action === "done" ? " done" : ` to ${to}`}.`;
const COLS = "id, title, due, done, recur, assigned_to, assigned_to_name, reassign_note, link_kind, thread_id";

function handler({ query, run, wrap, actor, OU, trashRow, linkedTaskChange, taskDays, UNDO_SECONDS }) {
  const db = { query, run };
  const ownerOf = async (orgId, id) => (await OU.orgUser(orgId, id, { allowInactive: true })).user || null;

  // One task finished (1) or opened again (0). Answers why not, or null.
  async function setDone(req, t, done) {
    const orgId = req.user.orgId;
    const linked = await linkedTaskChange(req, t.id, { done });
    if (linked && linked.refused) return linked.refused.sentence;
    if (!linked) await run(`UPDATE tasks SET done=?, completed_at=${done ? "NOW()" : "NULL"}, completed_by_name=?, closed_reason=${done ? "closed_reason" : "NULL"}, updated_at=NOW() WHERE id=? AND org_id=?`,
      [done, done ? actor(req).name : null, t.id, orgId]);
    if (done) await REPEAT.afterDone(db, orgId, t, (await taskDays(orgId)).today); else await REPEAT.afterUndone({ run }, orgId, t);   // FLOWS-1
    await TPAIR.onTick(db, { orgId, taskId: t.id, done, who: actor(req) });   // MONEY-3 item 6
    return null;
  }

  // ── The Undo of a saved press ─────────────────────────────────────────────
  // Each task is read as it is NOW. Pressing again after a stop carries on: one already back is passed over.
  async function putBack(req, batchId) {
    const orgId = req.user.orgId;
    const h = await WE.savedOf(db, orgId, KIND, batchId, { by: actor(req) });
    if (!h) return { status: 404, body: { error: "not_found", sentence: "That change is no longer in Recent changes." } };
    if (h.undone) return { status: 409, body: { error: "already_undone", sentence: "Those tasks were already put back." } };
    const { of, set, before } = h.saved;
    const changed = [], skipped = []; let kept = 0;
    const notTheirs = new Set(await require("../auth/portfolio").hiddenTasks(req.user, orgId, before.map(b => b.id)));   // FIX-232: as it is now, not as it was at the press
    for (const was of before) {
      const [t] = await query(`SELECT ${COLS} FROM tasks WHERE id=? AND org_id=?`, [was.id, orgId]);
      if (!t || notTheirs.has(t.id)) { kept++; continue; }   // deleted since, or no longer theirs
      if (of === "done") {
        if (t.done !== 1) continue;
        const why = await setDone(req, t, 0);
        if (why) skipped.push({ id: t.id, title: t.title, sentence: why }); else changed.push(t.id);
      } else if (of === "move") {
        if ((t.due || "") === was.due) continue;
        let ok = false;
        if (t.due === set.due) {
          const linked = await linkedTaskChange(req, t.id, { due: was.due });
          ok = linked ? ((await query("SELECT due FROM tasks WHERE id=? AND org_id=?", [t.id, orgId]))[0] || {}).due === was.due   // a finished step keeps its day
            : (await run("UPDATE tasks SET due=?, updated_at=NOW() WHERE id=? AND org_id=? AND due=?", [was.due, t.id, orgId, set.due])).changes > 0;
        }
        if (ok) changed.push(t.id); else kept++;
      } else {
        if ((t.assigned_to || null) === was.assignedTo) continue;
        const u = await ownerOf(orgId, was.assignedTo);
        const { changes } = await run("UPDATE tasks SET assigned_to=?, assigned_to_name=?, reassign_note=?, updated_at=NOW() WHERE id=? AND org_id=? AND assigned_to=?",
          [u ? u.id : null, u ? u.name : null, was.note, t.id, orgId, set.assignedTo]);
        if (!changes) { kept++; continue; }
        if (t.link_kind === "next_step" && t.thread_id)
          await run("UPDATE threads SET owner_id=?, owner_name=? WHERE id=? AND org_id=? AND owner_id=? AND closed_at IS NULL", [u ? u.id : null, u ? u.name : null, t.thread_id, orgId, set.assignedTo]);
        changed.push(t.id);
      }
    }
    await WE.finish(db, orgId, KIND, batchId, actor(req), "Undo");
    const stay = kept + skipped.length;
    const sentence = [changed.length || stay ? `Put back ${tasks(changed.length)}.` : "Every one of those tasks is already as it was.",
      kept ? `${kept} ${kept === 1 ? "was changed since and stays as it is" : "were changed since and stay as they are"}.` : "",
      skipped.length ? `${skipped.length} left as ${skipped.length === 1 ? "it is" : "they are"}: ${skipped[0].sentence}` : ""].filter(Boolean).join(" ");
    return { status: 200, body: { action: "restore", changed, skipped, kept, stayed: stay, sentence } };
  }

  // The same from a tab opened before FIX-209, which sends the old values itself.
  async function restoreFrom(req, t, want) {
    const orgId = req.user.orgId;
    if (want.assignedTo !== undefined && want.assignedTo !== t.assigned_to) {
      const u = await ownerOf(orgId, want.assignedTo);
      await run("UPDATE tasks SET assigned_to=?, assigned_to_name=?, updated_at=NOW() WHERE id=? AND org_id=?", [u ? u.id : null, u ? u.name : null, t.id, orgId]);
      if (t.link_kind === "next_step" && t.thread_id && u)
        await run("UPDATE threads SET owner_id=?, owner_name=? WHERE id=? AND org_id=? AND closed_at IS NULL", [u.id, u.name, t.thread_id, orgId]);
    }
    if (want.due !== undefined && String(want.due) !== String(t.due || "")) {
      const linked = await linkedTaskChange(req, t.id, { due: want.due });
      if (!linked && /^(\d{4}-\d{2}-\d{2})?$/.test(String(want.due))) await run("UPDATE tasks SET due=?, updated_at=NOW() WHERE id=? AND org_id=?", [want.due, t.id, orgId]);
    }
  }

  return wrap(async (req, res) => {
    const orgId = req.user.orgId, b = req.body || {}, action = String(b.action || "");
    const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(String))].slice(0, 200) : [];
    if (!ids.length || !ACTIONS.includes(action))
      return res.status(400).json({ error: "bad_bulk", sentence: "Pick some tasks and one thing to do to them." });
    if (action === "restore" && b.batchId) {
      const r = await putBack(req, String(b.batchId).slice(0, 64));
      if (req.audit && r.status === 200) req.audit.after({ action, changed: r.body.changed, skipped: r.body.skipped.map(x => x.id) });
      return res.status(r.status).json(r.body);
    }
    const rows = await query(`SELECT ${COLS} FROM tasks WHERE org_id=? AND id = ANY(?::text[])`, [orgId, ids]);   // REDTEAM-2: one bound array
    let owner = null;
    if (action === "reassign") {
      const { ok, user: u } = await OU.orgUser(orgId, b.assignedTo);
      if (!ok || !b.assignedTo) return OU.refuse(res, "assignedTo");
      owner = u;
    }
    if (action === "move" && !DAY.test(String(b.due || ""))) return res.status(400).json({ error: "bad_due_date", sentence: "The date must be a day." });

    const before = [], changed = [], skipped = [], undoIds = [];
    const skip = (t, sentence) => skipped.push({ id: t.id, title: t.title, sentence });
    const todo = rows.filter(t => {
      if (action === "move" && t.done === 1 && t.link_kind === "next_step" && t.due !== b.due) { skip(t, "That next step is already done."); return false; }   // its day can't move, so it is never said to have
      return action === "move" ? (t.due || "") !== b.due : action === "reassign" ? t.assigned_to !== owner.id : action === "done" ? t.done !== 1 : action === "undone" ? t.done !== 0 : true;
    });

    const saves = !!WORDS[action] && todo.length > 0, batchId = saves ? newId("tkb") : null;
    const to = action === "move" ? (await import("../../shared/displayDate.js")).displayDate(b.due) : owner ? owner.name || owner.email || "them" : null;
    const undo = saves ? { path: "/tasks/bulk", body: { action: "restore", batchId, ids: todo.map(t => t.id) } } : null;
    if (saves) await WE.begin(db, { orgId, kind: KIND, id: batchId, who: actor(req), sentence: line(action, todo.length, to, true),
      undo: { ...undo, saved: { of: action, set: action === "move" ? { due: b.due } : owner ? { assignedTo: owner.id } : {},
        before: action === "move" ? todo.map(t => ({ id: t.id, due: t.due || "" })) : action === "reassign" ? todo.map(t => ({ id: t.id, assignedTo: t.assigned_to || null, note: t.reassign_note || null })) : [] } } });

    for (const t of todo) {
      if (action === "reassign") {
        await run("UPDATE tasks SET assigned_to=?, assigned_to_name=?, reassign_note=?, updated_at=NOW() WHERE id=? AND org_id=?",
          [owner.id, owner.name || "", String(b.note || "").slice(0, 500) || null, t.id, orgId]);
        if (t.link_kind === "next_step" && t.thread_id)
          await run("UPDATE threads SET owner_id=?, owner_name=? WHERE id=? AND org_id=? AND closed_at IS NULL", [owner.id, owner.name, t.thread_id, orgId]);
      } else if (action === "move") {
        const linked = await linkedTaskChange(req, t.id, { due: b.due });
        if (linked && linked.refused) { skip(t, linked.refused.sentence); continue; }
        if (!linked) await run("UPDATE tasks SET due=?, updated_at=NOW() WHERE id=? AND org_id=?", [b.due, t.id, orgId]);
      } else if (action === "done" || action === "undone") {
        if (batchId) await WE.saveBefore(db, orgId, KIND, batchId, { id: t.id });
        const why = await setDone(req, t, action === "done" ? 1 : 0);
        if (why) { skip(t, why); continue; }
      } else if (action === "delete") {
        if (t.link_kind === "next_step" || t.link_kind === "deadline") {
          skip(t, t.link_kind === "deadline" ? "A grant deadline goes when it is taken off the grant." : "A next step goes when it is dismissed on the Thread.");
          continue;
        }
        const undoId = await trashRow("tasks", t.id, req);
        if (undoId) undoIds.push(undoId);
      } else {
        const want = (Array.isArray(b.before) ? b.before : []).find(x => x && x.id === t.id);
        if (!want) continue;
        await restoreFrom(req, t, want);
      }
      before.push({ id: t.id, due: t.due || "", done: t.done, assignedTo: t.assigned_to || null });
      changed.push(t.id);
    }
    if (saves && changed.length) await WE.say(db, orgId, KIND, batchId, line(action, changed.length, to));
    else if (saves) await WE.finish(db, orgId, KIND, batchId, actor(req), "nothing changed");
    if (req.audit) req.audit.after({ action, changed, skipped: skipped.map(x => x.id) });
    // FIX-253: said to whoever pressed, in the answer only. The saved line in Recent changes is read by the whole team.
    const note = owner && changed.length ? await SEES.noteForMany(req.user, orgId, owner.id, changed).catch(() => null) : null;
    res.json({ action, changed, skipped, before, undoIds, undoSeconds: UNDO_SECONDS,
      ...(WORDS[action] ? { undo: changed.length ? undo : null, sentence: changed.length ? line(action, changed.length, to) + (note ? ` ${note}` : "") : "Nothing to change: they were already that way." } : {}) });
  });
}

module.exports = { handler };
