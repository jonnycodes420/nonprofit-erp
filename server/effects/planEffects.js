// server/effects/planEffects.js · UNDO-1 item 3. A JOURNEY MOVED BY A TICK MOVES BACK WITH IT.
//
// Closing a next step (a task tick, Home's Done, a logged touch) runs
// advanceCultivationPlan: the journey's step is marked done, a one-step journey
// is finished, the next step's Thread opens. Reopening the step reopened the
// Thread and nothing else, so Renee's Birthday card stayed "completed" with
// its task open again.
//
// `advanceWithEffects` reads the person's journeys before and after the
// advance and records each change as an effect (write_effects), tagged with
// the next step whose close caused it. `reverseForThread` takes them back,
// newest first, when that step is reopened, by whichever door.
"use strict";

const { query: dbQuery, run: dbRun } = require("../../db");
const WE = require("./writeEffects");

// FIX-62 · ONE MOVE AT A TIME. Closing a step and recording what that moved is
// one turn for the person, and so is putting the journey back and reopening the
// step. Between the two halves anything else that advances the person's journeys
// (a journey applied, a trigger, another tab) saw a closed step: it moved the
// journey itself, recorded nothing, and the reopen then left step one done with
// step two's Thread open. The lock is the journey's own, and re-entrant.
const oneMove = (orgId, donorId, fn) => donorId ? require("../shared/personLock").withPersonLock("journey", orgId, donorId, fn) : fn();

// FIX-258 · ONE SAVE. Closing a step, what Undo reads of it and the journey's move are saved together or not at all, inside that
// turn. So a door answers AFTER this returns, and fn asks for no connection of its own. The person's thank-you lock and gifts
// come first: a contact and "Mark as thanked" take those and then the Thread (server/thanks/contactStep.js), so a Done that
// took the Thread first could stop them both.
const NOT_SAVED = "Steward couldn't save that, so nothing changed. Try again in a moment.";
const oneSave = (orgId, donorId, fn) => oneMove(orgId, donorId, () => require("../db/query").inOneStep(async () => {
  try {
    if (donorId) await require("../shared/outbox").dep("holdThanks")(orgId, [donorId]);
    const out = await fn();
    await dbQuery("SELECT 1");   // an error swallowed in here would be a save that never was (inOneSave, server/db/query.js)
    return out;
  } catch (e) { if (e && typeof e === "object") e.notSaved = NOT_SAVED; throw e; }
}));

async function snapshot(orgId, donorId) {
  const plans = await dbQuery("SELECT id, status, closed_at FROM cultivation_plans WHERE org_id=? AND donor_id=?", [orgId, donorId]);
  const steps = plans.length ? await dbQuery(
    "SELECT id, plan_id, status, closed_at, closed_by, closed_by_name, thread_id FROM cultivation_plan_steps WHERE org_id=? AND plan_id = ANY(?::text[])",
    [orgId, plans.map(p => p.id)]) : [];
  return { plans: new Map(plans.map(p => [p.id, p])), steps: new Map(steps.map(s => [s.id, s])) };
}

// Run the advance and record what it changed. `parent` is the write
// ({ orgId, kind, id, donorId, who }); `causeThreadId` the step that closed.
// FIX-258: the move and its record are one save, so an Undo never finds half of it.
const advanceWithEffects = (advance, parent, causeThreadId, opts) => oneSave(parent.orgId, parent.donorId, () => advanceAndRecord(advance, parent, causeThreadId, opts));
async function advanceAndRecord(advance, parent, causeThreadId, opts = {}) {
  const { orgId, donorId } = parent;
  await require("../shared/raceHold").at(`journey-close:${donorId}`);
  const before = await snapshot(orgId, donorId);
  const out = await advance(orgId, donorId, opts);
  if (!before.plans.size) return out;
  await require("../shared/raceHold").at(`journey-moved:${donorId}`);
  const after = await snapshot(orgId, donorId);
  const db = { query: dbQuery, run: dbRun };
  // A plan has one open step (cult_step_one_open) and a reverse runs newest first, so the step that
  // opened is recorded last: it goes back to waiting before the one that closed opens again. Recorded in
  // the order the rows were read, it depended on the plan Postgres chose (the index by seq until the table
  // has statistics, then row order), and step one now and then stayed done after its reopen.
  const moved = [...after.steps].filter(([id, s]) => { const b = before.steps.get(id); return b && !(b.status === s.status && b.thread_id === s.thread_id); })
    .sort(([, x], [, y]) => (x.status === "open") - (y.status === "open"));
  for (const [id, s] of moved) {
    await WE.record(db, parent, { kind: "plan_advanced", table: "cultivation_plan_steps", rowId: id, before: before.steps.get(id),
      after: { status: s.status }, causeThreadId });
  }
  for (const [id, p] of after.plans) {
    const b = before.plans.get(id);
    if (!b || b.status === p.status) continue;
    await WE.record(db, parent, { kind: "journey_completed", table: "cultivation_plans", rowId: id, before: b,
      after: { status: p.status }, causeThreadId });
  }
  // The next step the advance opened goes first on a reverse (newest first).
  for (const [id, s] of after.steps) {
    const b = before.steps.get(id);
    if (b && s.thread_id && s.thread_id !== b.thread_id && s.status === "open" && b.status === "pending") {
      await WE.record(db, parent, { kind: "step_opened", table: "threads", rowId: s.thread_id, before: null, causeThreadId });
    }
  }
  return out;
}

// SENDS-3 item 6 · A STEP THAT GOES BACK TAKES ITS TRACES WITH IT. When a
// journey step the advance had opened is pending again, its "Journey step: …"
// line leaves the timeline and its draft (journeyStart.journeyTemplateDraft,
// key journey-step:<step id>) is archived by system:undo, so the review queue
// holds nothing for a step that is not open. When the step opens again, the
// line is written again and the draft comes back (journeyStart).
async function retireReopened(db, orgId, results) {
  const ids = [...new Set((results || []).filter(r => r.ok && r.kind === "plan_advanced" && r.table === "cultivation_plan_steps").map(r => r.rowId))];
  if (!ids.length) return { lines: 0, drafts: 0 };
  const back = await db.query("SELECT id FROM cultivation_plan_steps WHERE org_id=? AND id = ANY(?::text[]) AND status='pending'", [orgId, ids]);
  let lines = 0, drafts = 0;
  for (const { id } of back) {
    const key = `journey-step:${id}`;
    const l = await db.run(`DELETE FROM interactions WHERE org_id=? AND metadata->>'line_key' = ? AND metadata->>'via' = 'journey_step'`, [orgId, key]);
    lines += (l && l.changes) || 0;
    const d = await db.run(`UPDATE milestone_drafts SET status='archived', archived_at=NOW(), archived_by='system:undo', archived_by_name='Steward (the step was undone)'
                             WHERE org_id=? AND milestone_key=? AND status='pending_review'`, [orgId, key]);
    drafts += (d && d.changes) || 0;
    await require("../shared/outbox").dep("journeyThanks")(orgId, id, { open: false });   // FIX-285: its gift's thank-you doesn't wait with it
  }
  return { lines, drafts };
}

// Reopening step `threadId`: every journey change its close caused goes back.
async function reverseForThread(db, orgId, threadId, who) {
  const D = db || { query: dbQuery, run: dbRun };
  const out = await WE.reverse(D, orgId, { causeThreadId: threadId }, who,
    { kinds: ["plan_advanced", "journey_completed", "step_opened"], reason: "the step was reopened" });
  await retireReopened(D, orgId, out);
  await require("../shared/raceHold").at(`journey-reopen:${threadId}`);
  return out;
}

// SENDS-3 item 6: every effect one write recorded (the rail's Mark done), newest first.
async function reverseForParent(db, orgId, parentKind, parentId, who) {
  const D = db || { query: dbQuery, run: dbRun };
  const out = await WE.reverse(D, orgId, { parentKind, parentId }, who, { reason: "the step was reopened" });
  await retireReopened(D, orgId, out);
  return out;
}

module.exports = { oneMove, oneSave, advanceWithEffects, reverseForThread, reverseForParent, retireReopened, snapshot };
