// server/donors/doNotContact.js · FIX-73 item 2. WHAT THE DO-NOT-CONTACT MARK CLOSES, AND WHAT TAKING IT OFF OPENS AGAIN.
//
// No new thank-you step or task is made for someone marked do not contact (helpers-3.js openGiftThread, thankYouOnce.js),
// and their drafts are in no list (shared/numbers/thankBacklog.js OPEN_DRAFT). The one that was already open stayed: the
// page said "Steward suggests no thank-you" beside "Next step: Send thank-you note". The mark closes the thank-you steps
// and tasks a gift opened, the way marking someone deceased does (deceased.js). A step a person planned, and a journey's,
// are theirs and stay. Taking the mark off opens again what this closed.
"use strict";
const { THANK_TYPES } = require("../shared/thankYouOnce");
const { THANK_TASK } = require("../thanks/thankPair");

const REASON = "do_not_contact", TASK_REASON = "Closed: marked do not contact";
// SQL: step `t` is a gift's own thank-you, open.
const GIFT_THANK_STEP = (t = "t") => `(${t}.closed_at IS NULL AND ${t}.opening_gift_id IS NOT NULL AND ${t}.next_step_type = ANY(?::text[])
    AND NOT EXISTS (SELECT 1 FROM cultivation_plan_steps ps WHERE ps.org_id = ${t}.org_id AND ps.thread_id = ${t}.id))`;

// `on`: is the person marked now? Safe to call again: it changes only what is still open, or what it closed itself.
async function onMark(db, { orgId, donorId, on, who }) {
  if (on) {
    const steps = await db.run(`UPDATE threads t SET closed_at = NOW(), close_kind = 'dismissed', close_reason = ? WHERE t.org_id = ? AND t.donor_id = ? AND ${GIFT_THANK_STEP("t")}`,
      [REASON, orgId, donorId, THANK_TYPES]);
    // a step's linked task is done by the thread's trigger; who closed it and why are said here (giftCloses.js does the same)
    const linked = await db.run(`UPDATE tasks t SET completed_at = NOW(), completed_by_name = ?, closed_reason = ?, updated_at = NOW()
        WHERE t.org_id = ? AND t.donor_id = ? AND t.done = 1 AND t.closed_reason IS NULL AND t.completed_by_name IS NULL AND t.completed_at IS NULL
          AND EXISTS (SELECT 1 FROM threads th WHERE th.id = t.thread_id AND th.org_id = t.org_id AND th.close_reason = ?)`, [(who && who.name) || "Steward", TASK_REASON, orgId, donorId, REASON]);
    const tasks = await db.run(`UPDATE tasks t SET done = 1, completed_at = NOW(), completed_by_name = ?, closed_reason = ?, updated_at = NOW()
        WHERE t.org_id = ? AND t.donor_id = ? AND t.done = 0 AND t.voided_at IS NULL AND ${THANK_TASK("t")}`, [(who && who.name) || "Steward", TASK_REASON, orgId, donorId]);
    return { steps: Number(steps.changes) || 0, tasks: (Number(tasks.changes) || 0) + (Number(linked.changes) || 0) };
  }
  const tasks = await db.run(`UPDATE tasks SET done = 0, completed_at = NULL, completed_by_name = NULL, closed_reason = NULL, updated_at = NOW()
      WHERE org_id = ? AND donor_id = ? AND voided_at IS NULL AND thread_id IS NULL AND closed_reason = ?`, [orgId, donorId, TASK_REASON]);
  // one open step per person: the newest comes back, unless another has opened since, or its gift has been thanked
  const steps = await db.run(`UPDATE threads SET closed_at = NULL, close_kind = NULL, close_reason = NULL
      WHERE id = (SELECT t.id FROM threads t JOIN gifts g ON g.id = t.opening_gift_id AND g.org_id = t.org_id
                   WHERE t.org_id = ? AND t.donor_id = ? AND t.close_reason = ? AND g.thanked_at IS NULL ORDER BY t.closed_at DESC, t.id LIMIT 1)
        AND NOT EXISTS (SELECT 1 FROM threads o WHERE o.org_id = threads.org_id AND o.donor_id = threads.donor_id AND o.closed_at IS NULL)`, [orgId, donorId, REASON]);
  // the reopened step's task is open again by the thread's trigger; its closing words go
  await db.run(`UPDATE tasks SET completed_at = NULL, completed_by_name = NULL, closed_reason = NULL WHERE org_id = ? AND donor_id = ? AND thread_id IS NOT NULL AND done = 0 AND closed_reason = ?`,
    [orgId, donorId, TASK_REASON]);
  return { steps: Number(steps.changes) || 0, tasks: Number(tasks.changes) || 0 };
}

module.exports = { onMark, GIFT_THANK_STEP };
