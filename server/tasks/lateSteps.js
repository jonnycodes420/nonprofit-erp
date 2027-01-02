// server/tasks/lateSteps.js · FIX-273. THE "DID NOT ARRIVE" STEP, CLOSED WHEN THE GIFT COMES IN. server/core/missedStep.js says which.
//
// A new day, new words, a snooze, a note, a logged call or a draft makes it somebody's own, and then it stays open. Handing it to
// somebody else does not.
"use strict";
const { query, run } = require("../../db");
const MISSED = require("../core/missedStep");

const UNTOUCHED = `t.created_by LIKE 'system:%' AND t.edited_at IS NULL AND t.due_date = t.opened_on AND t.original_due_date IS NULL AND t.due_time IS NULL
  AND t.snoozed_until IS NULL AND t.followon_type IS NULL AND t.opening_interaction_id IS NULL AND t.calendar_event_id IS NULL AND t.draft_note IS NULL
  AND t.next_step_label LIKE '% did not arrive on the %'
  AND NOT EXISTS (SELECT 1 FROM tasks k WHERE k.org_id = t.org_id AND k.thread_id = t.id
                    AND (k.edited_at IS NOT NULL OR COALESCE(k.notes, '') <> '' OR k.snoozed_at IS NOT NULL OR COALESCE(k.checklist, '[]'::jsonb) <> '[]'::jsonb OR k.recur IS NOT NULL OR k.priority <> 'medium'))
  AND NOT ${MISSED.WORKED_ON("t")}`;

// `paid`: [{ step_id }]. Answers the steps it closed, each with its person. The linked task is done by the step's own trigger; who and why are said here.
async function closeLate(orgId, paid, { reason, taskReason }) {
  const rows = await query(`UPDATE threads t SET closed_at = NOW(), close_kind = 'dismissed', close_reason = ?
                             WHERE t.org_id = ? AND t.id = ANY(?::text[]) AND t.closed_at IS NULL AND ${UNTOUCHED} RETURNING t.id, t.donor_id`, [reason, orgId, paid.map(p => p.step_id)]);
  if (rows.length) await run(`UPDATE tasks SET completed_at = COALESCE(completed_at, NOW()), completed_by_name = COALESCE(completed_by_name, 'Steward'), closed_reason = ?
                               WHERE org_id = ? AND thread_id = ANY(?::text[]) AND done = 1`, [taskReason, orgId, rows.map(r => r.id)]);
  return rows;
}
// The rule of a saved group: which people it holds because they didn't give is read from it.
const groupRule = async (q, orgId, id) => (await q("SELECT kind, rules FROM audiences WHERE id = ? AND org_id = ?", [id, orgId]))[0] || null;

MISSED.register({ closeLate, groupRule });
module.exports = { closeLate };
