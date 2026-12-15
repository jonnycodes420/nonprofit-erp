// server/memberships/stopReminders.js · HONEST-13 item 2. A CANCELED MEMBERSHIP ASKS NOBODY TO RENEW IT.
//
// The renewal sweep already skips a canceled membership and one set to end at its term. But a reminder that was
// open BEFORE the cancel stayed: the "Renew ..." step on the Thread (with its drafted note and its task), and a
// running "Membership ending soon" journey whose next step is "Call if they have not renewed". Canceling now stops
// both, and the cancel's Undo puts both back:
//   · the step closes as dismissed and its task is taken off the list (voided, never shown Done: nobody did it),
//     both recorded in write_effects under the cancel, so Undo is writeEffects.reverse;
//   · the journey is stopped the way Stop on the profile stops it (majorGifts/planStop.js), and Undo resumes it.
"use strict";
const WE = require("../effects/writeEffects");
const PS = require("../majorGifts/planStop");

const PARENT = "membership_cancel";
const EVENT = id => `membership_ending:${id}:`;

async function stop(db, { orgId, membership, opId, who }) {
  const parent = { orgId, kind: PARENT, id: opId, donorId: membership.donor_id, who };
  const out = { steps: 0, journeys: 0 };
  if (membership.renewal_thread_id) {
    const [th] = await db.query("SELECT * FROM threads WHERE id=? AND org_id=? AND closed_at IS NULL", [membership.renewal_thread_id, orgId]);
    if (th) {
      const tasks = await db.query("SELECT * FROM tasks WHERE org_id=? AND thread_id=? AND COALESCE(done,0)=0 AND voided_at IS NULL", [orgId, th.id]);
      await db.run("UPDATE threads SET closed_at=NOW(), close_kind='dismissed', close_reason='handled_outside' WHERE id=? AND org_id=? AND closed_at IS NULL", [th.id, orgId]);
      await WE.record(db, parent, { kind: "step_closed", table: "threads", rowId: th.id, before: th });
      for (const t of tasks) {
        await db.run("UPDATE tasks SET done=0, voided_at=NOW(), voided_reason='membership_canceled', updated_at=NOW() WHERE id=? AND org_id=?", [t.id, orgId]);
        await WE.record(db, parent, { kind: "task_voided", table: "tasks", rowId: t.id, before: t });
      }
      out.steps = 1;
    }
  }
  const plans = await db.query(
    "SELECT * FROM cultivation_plans WHERE org_id=? AND donor_id=? AND status='active' AND LEFT(COALESCE(trigger_event,''), ?) = ?",
    [orgId, membership.donor_id, EVENT(membership.id).length, EVENT(membership.id)]);
  for (const p of plans) { await PS.stopRow(db, p, who); out.journeys++; }
  return { ...out, planIds: plans.map(p => p.id) };
}

// Undo of the cancel. `planIds` are the journeys that cancel stopped, as its Undo carries them.
async function restart(db, { orgId, membership, opId, planIds, who, advance }) {
  if (opId) await WE.reverse(db, orgId, { parentKind: PARENT, parentId: String(opId) }, who, { reason: "undone", kinds: ["step_closed", "task_voided"] });
  for (const id of Array.isArray(planIds) ? planIds.slice(0, 20) : []) {
    const [p] = await db.query("SELECT * FROM cultivation_plans WHERE id=? AND org_id=? AND donor_id=? AND status='abandoned' AND end_reason='stopped' AND LEFT(COALESCE(trigger_event,''), ?) = ?",
      [String(id), orgId, membership.donor_id, EVENT(membership.id).length, EVENT(membership.id)]);
    if (!p) continue;
    const [live] = await db.query("SELECT id FROM cultivation_plans WHERE org_id=? AND donor_id=? AND template_id=? AND status='active'", [orgId, p.donor_id, p.template_id]);
    if (!live) await PS.resumeRow(db, p, who, advance);
  }
}

module.exports = { stop, restart };
