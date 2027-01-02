// server/donors/refundThanks.js · SAFE-4 item 5. A REFUND CANCELS THE GIFT'S THANK-YOU TASK, LIKE A DELETE DOES.
//
// Fleet (4 to 5 Dec): "Refunding a gift does not cancel its automatic thank-you task; deleting the gift
// does." The delete voids the tasks the gift made (tasks.source_gift_id, thanks_gift_id) and dismisses
// the next step it opened (threads.opening_gift_id) (server/donors/gifts.js, FIX-10/FIX-31). A refund
// now does the same for the thank-you still waiting:
//   · in full: each open task is voided (voided_reason 'gift_refunded') and the open thank-you step is
//     dismissed; nobody is asked to thank someone for money that went back;
//   · in part: the task stays, and its notes say so ("Partly refunded: $40 of the $100 gift on
//     Dec 5, 2026. The thank-you still stands for $60.").
// Each change is a write_effects effect under the refund's own header (refundUndo.recordRefund), so
// Undo refund (POST /refunds/:id/undo, WE.reverse) puts the task and the step back exactly as they were.
// Tasks a person typed by hand carry no source_gift_id, so they are never reached.
"use strict";
const WE = require("../effects/writeEffects");
const { storedCentsOr0 } = require("../money/cents");

const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : ""; };

// The open thank-you work this gift made: its tasks, and the next step it opened (with that step's task).
async function openThanks(db, orgId, giftId) {
  const threads = await db.query("SELECT * FROM threads WHERE org_id=? AND opening_gift_id=? AND closed_at IS NULL", [orgId, giftId]);
  const tasks = await db.query(
    `SELECT * FROM tasks WHERE org_id=? AND voided_at IS NULL AND COALESCE(done, 0) = 0
        AND (source_gift_id = ? OR thanks_gift_id = ? OR (thread_id IS NOT NULL AND thread_id = ANY(?::text[])))`,
    [orgId, giftId, giftId, threads.map(t => t.id)]);
  return { tasks, threads };
}

// After the refund row is written and its header begun. Answers { cancelled, noted, sentence }.
async function onRefund(db, { orgId, g, refundId, cents, full, leftCents, day, who, dispute = false }) {
  if (!refundId) return { cancelled: 0, noted: 0, sentence: "" };
  const parent = { orgId, kind: "refund", id: refundId, donorId: g.donor_id, who };
  const { tasks, threads } = await openThanks(db, orgId, g.id);
  if (!tasks.length && !threads.length) return { cancelled: 0, noted: 0, sentence: "" };
  const giftC = storedCentsOr0(g.amount);
  if (full) {
    // Tasks first, so the step's close (whose trigger marks its task done) is reversed before them.
    for (const t of tasks) {
      await WE.record(db, parent, { kind: "task_voided", table: "tasks", rowId: t.id, before: t });
      await db.run("UPDATE tasks SET voided_at = NOW(), voided_reason = 'gift_refunded', updated_at = NOW() WHERE id=? AND org_id=?", [t.id, orgId]);
    }
    for (const th of threads) {
      await WE.record(db, parent, { kind: "step_closed", table: "threads", rowId: th.id, before: th });
      await db.run("UPDATE threads SET closed_at = NOW(), close_kind = 'dismissed', close_reason = 'gift_refunded' WHERE id=? AND org_id=? AND closed_at IS NULL", [th.id, orgId]);
    }
    const n = tasks.length || threads.length;
    return { cancelled: n, noted: 0, sentence: n === 1 ? "Its thank-you task is cancelled." : `Its ${n} thank-you tasks are cancelled.` };
  }
  const note = `${dispute ? "Partly taken back by the bank" : "Partly refunded"}: ${usd(cents)} of the ${usd(giftC)} gift on ${dayWords(day)}. The thank-you still stands for ${usd(leftCents)}.`;
  for (const t of tasks) {
    await WE.record(db, parent, { kind: "task_noted", table: "tasks", rowId: t.id, before: { notes: t.notes == null ? null : t.notes } });
    await db.run("UPDATE tasks SET notes = ?, updated_at = NOW() WHERE id=? AND org_id=?", [[t.notes, note].filter(Boolean).join("\n"), t.id, orgId]);
  }
  return { cancelled: 0, noted: tasks.length, sentence: tasks.length ? `Its thank-you task stays, and says ${dispute ? "what the bank took back" : "the gift was partly refunded"}.` : "" };
}

module.exports = { onRefund, openThanks };
