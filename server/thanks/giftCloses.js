// server/thanks/giftCloses.js · FIX-70 item 3. A THANKED GIFT HAS NO OPEN "SEND A THANK-YOU".
//
// Fleet (Ada): the profile said her gift was thanked while its thank-you task stood 23 days overdue. thankPair.js
// moves the gift and its draft when the TASK is done; the other way round, only "I sent it" closed anything, and only
// the Thread step. Every door that thanks a gift passes through giftSignals.thanked, so the closing sits there:
//
//   close     the gift's own thank-you tasks (thankPair.THANK_TASK) are done, and the person's open thank-you step closes
//             once no gift of theirs is still owed thanks (mayAsk.OWED: with one left, the step names that one,
//             server/tasks/thankGift.js). Each close is a write_effects effect under the gift. FIX-285: when the only gifts
//             left have tasks of their own the step stays too, or a waiting journey would open sooner; it names the newest,
//             whose task goes (STEP_NAMES), and comes back if this thanks is taken back.
//   reopen    the gift is not thanked after all (Undo, Mark not thanked, the box un-ticked): exactly what its thanks
//             closed is open again. A task she finished herself, or a step closed another way, stays as it is.
//   settleStale   tasks left open by a gift thanked before this build: closed by the hourly job, with the reason.
// A receipt is not a thank-you (shared/numbers/thanks.js) and reaches none of this.
"use strict";
const { query, run } = require("../../db");
const WE = require("../effects/writeEffects");
const TH = require("../../shared/numbers/thanks");

const PARENT = "gift_thanked_closes";
const STEP_REASON = "gift_thanked";
const STEP_NAMES = "step_names_it";
const TASK_REASON = "Closed when the gift was thanked";
const db = { query, run };
const idList = v => [...new Set((Array.isArray(v) ? v : [v]).filter(Boolean).map(String))];

// Call inside the thanks' own transaction, after the gifts are stamped. `interactionId`: the timeline line the thanks
// wrote, so the step closes as its outcome. `keepTask`/`keepThread`: the row whose own Done is doing the thanking.
// `drafts`: a drafted thank-you whose every gift is now thanked leaves the queue.
// Answers { tasks: [ids], threads: [ids], drafts: [ids] }.
async function close(orgId, giftIds, who, { interactionId = null, keepTask = null, keepThread = null, drafts = false } = {}) {
  const TP = require("./thankPair");
  const ids = idList(giftIds);
  const out = { tasks: [], threads: [], drafts: [] };
  if (!orgId || !ids.length) return out;
  if (drafts) out.drafts = await require("../outreach/draftGifts").settle(query, orgId, ids);
  const gifts = await TH.thankedOf(query, orgId, ids);
  if (!gifts.length) return out;
  const name = (who && who.name) || null;
  const tasks = await query(
    `UPDATE tasks t SET done = 1, completed_at = NOW(), completed_by_name = ?, closed_reason = ?, updated_at = NOW()
      WHERE t.org_id = ? AND (t.thanks_gift_id = ANY(?::text[]) OR t.source_gift_id = ANY(?::text[])) AND ${TP.THANK_TASK("t")}
        AND COALESCE(t.done, 0) = 0 AND t.voided_at IS NULL AND t.thread_id IS NULL AND t.id IS DISTINCT FROM ?::text
      RETURNING t.id, t.donor_id, COALESCE(t.thanks_gift_id, t.source_gift_id) AS gift_id`,
    [name, TASK_REASON, orgId, gifts.map(g => g.id), gifts.map(g => g.id), keepTask]);
  out.tasks = tasks.map(t => t.id);
  const people = idList(gifts.map(g => g.donor_id));
  const steps = people.length ? (await query(
    `SELECT id, donor_id, next_step_type, next_step_label, opening_gift_id FROM threads
      WHERE org_id = ? AND donor_id = ANY(?::text[]) AND closed_at IS NULL AND id IS DISTINCT FROM ?::text`, [orgId, people, keepThread])).filter(TP.isThankThread) : [];
  const owed = steps.length ? await require("../../shared/numbers/mayAsk").newestOwed(query, orgId, steps.map(s => s.donor_id)) : new Map();
  const ended = steps.filter(s => !owed.has(s.donor_id));
  const named = await stepTakes(orgId, steps.filter(s => s.opening_gift_id && owed.has(s.donor_id)).map(s => s.donor_id), owed);   // a journey's step for something else names no gift
  if (ended.length) {
    out.threads = (await query(`UPDATE threads SET closed_at = NOW(), close_kind = ?, close_reason = ?, closing_interaction_id = ?
        WHERE org_id = ? AND id = ANY(?::text[]) AND closed_at IS NULL RETURNING id`,
      [interactionId ? "outcome" : "dismissed", STEP_REASON, interactionId, orgId, ended.map(s => s.id)])).map(r => r.id);
    // its linked task is done by the thread's trigger; who and when are said here
    await run(`UPDATE tasks SET completed_at = COALESCE(completed_at, NOW()), completed_by_name = COALESCE(completed_by_name, ?), closed_reason = ?
                WHERE org_id = ? AND thread_id = ANY(?::text[]) AND done = 1`, [name, TASK_REASON, orgId, out.threads]);
  }
  const closedSteps = ended.filter(s => out.threads.includes(s.id));
  await WE.recordMany(db, { orgId, kind: PARENT, who }, [
    ...tasks.map(t => ({ id: t.gift_id, donorId: t.donor_id, kind: "step_closed", table: "tasks", rowId: t.id, before: { done: 0, completed_at: null, completed_by_name: null } })),
    ...gifts.flatMap(g => named.filter(t => t.donor_id === g.donor_id).map(t => ({ id: g.id, donorId: g.donor_id, kind: "step_closed", table: "tasks", rowId: t.id, before: { voided_at: null, voided_reason: null } }))),
    // a step waited for any of the person's gifts this thanked, so taking any one of them back opens it again
    ...gifts.flatMap(g => closedSteps.filter(s => s.donor_id === g.donor_id).map(s => ({ id: g.id, donorId: g.donor_id, kind: "step_closed", table: "threads", rowId: s.id,
      before: { closed_at: null, close_kind: null, close_reason: null, closing_interaction_id: null } }))),
  ]);
  return out;
}

// FIX-285: of these people, whose thank-you step names no gift any more (each one owed has its own task), the newest gift's
// task goes, so the step names that gift. Answers the tasks: [{ id, donor_id }].
async function stepTakes(orgId, donorIds, newest) {
  if (!donorIds.length) return [];
  const names = await require("./stepGift").newestForStep(query, orgId, donorIds);
  const gifts = donorIds.filter(d => !names.has(d)).map(d => newest.get(d));
  return gifts.length ? query(`UPDATE tasks SET voided_at = NOW(), voided_reason = ?, updated_at = NOW()
      WHERE org_id = ? AND thanks_gift_id = ANY(?::text[]) AND thread_id IS NULL AND voided_at IS NULL AND COALESCE(done, 0) = 0 RETURNING id, donor_id`, [STEP_NAMES, orgId, gifts]) : [];
}

// Its thanks was taken back: that task is there again, while its gift still waits and the step is still open.
async function stepGives(orgId, taskIds) {
  const TP = require("./thankPair");
  const rows = (await query(`SELECT t.id, t.donor_id, t.thanks_gift_id, th.next_step_type, th.next_step_label FROM tasks t
      JOIN threads th ON th.org_id = t.org_id AND th.donor_id = t.donor_id AND th.closed_at IS NULL
     WHERE t.org_id = ? AND t.id = ANY(?::text[]) AND t.voided_reason = ?
       AND NOT EXISTS (SELECT 1 FROM tasks o WHERE o.org_id = t.org_id AND o.thanks_gift_id = t.thanks_gift_id AND o.voided_at IS NULL)`, [orgId, taskIds, STEP_NAMES])).filter(TP.isThankThread);
  const owed = new Set(rows.length ? (await require("../../shared/numbers/mayAsk").allOwed(query, orgId, rows.map(r => r.donor_id))).map(g => g.id) : []);
  const back = rows.filter(r => owed.has(r.thanks_gift_id)).map(r => r.id);
  return back.length ? (await run("UPDATE tasks SET voided_at = NULL, voided_reason = NULL, updated_at = NOW() WHERE org_id = ? AND id = ANY(?::text[]) AND voided_reason = ?", [orgId, back, STEP_NAMES])).changes || 0 : 0;
}

// The gifts wait again. Only rows still closed BY the thanks open, and a step only when the person has no newer one
// (FIX-209: of two steps the same gift's thanks closed, the later: one person has one open step).
async function reopen(orgId, giftIds, who, reason = "Undo") {
  const ids = idList(giftIds);
  const out = { tasks: 0, threads: 0 };
  if (!orgId || !ids.length) return out;
  const fx = await WE.standing(db, orgId, PARENT, ids);
  if (!fx.length) return out;
  const of = t => fx.filter(e => e.t === t).map(e => e.row_id);
  const threads = of("threads"), tasks = of("tasks");
  if (threads.length) {
    out.threads = (await run(`UPDATE threads t SET closed_at = NULL, close_kind = NULL, close_reason = NULL, closing_interaction_id = NULL
        WHERE t.org_id = ? AND t.id = ANY(?::text[]) AND t.closed_at IS NOT NULL AND t.close_reason = ?
          AND NOT EXISTS (SELECT 1 FROM threads l WHERE l.org_id = t.org_id AND l.donor_id = t.donor_id AND l.id = ANY(?::text[]) AND l.close_reason = t.close_reason AND (l.closed_at, l.id) > (t.closed_at, t.id))
          AND NOT EXISTS (SELECT 1 FROM threads o WHERE o.org_id = t.org_id AND o.donor_id = t.donor_id AND o.closed_at IS NULL)`, [orgId, threads, STEP_REASON, threads])).changes || 0;
    await run(`UPDATE tasks SET completed_at = NULL, completed_by_name = NULL, closed_reason = NULL WHERE org_id = ? AND thread_id = ANY(?::text[]) AND done = 0 AND closed_reason = ?`, [orgId, threads, TASK_REASON]);
  }
  if (tasks.length) await stepGives(orgId, tasks);
  if (tasks.length) out.tasks = (await run(`UPDATE tasks SET done = 0, completed_at = NULL, completed_by_name = NULL, closed_reason = NULL, updated_at = NOW()
      WHERE org_id = ? AND id = ANY(?::text[]) AND done = 1 AND closed_reason = ?`, [orgId, tasks, TASK_REASON])).changes || 0;
  await WE.undone(db, orgId, PARENT, ids, who, reason);
  return out;
}

// Thank-yous left open by a gift thanked before the rule above held, for every org (the hourly job) or one; at most 500 of
// each a run. Only a row untouched since its gift was thanked: one she opened again afterwards is hers.
async function settleStale(orgId = null) {
  const TP = require("./thankPair");
  const one = orgId ? "t.org_id = ? AND " : "", args = orgId ? [orgId] : [];
  const tasks = await query(
    `SELECT t.id, t.org_id FROM tasks t
      WHERE ${one}${TP.THANK_TASK("t")} AND COALESCE(t.done, 0) = 0 AND t.voided_at IS NULL AND t.thread_id IS NULL
        AND ${TH.THANKED_SINCE("t.org_id", "COALESCE(t.thanks_gift_id, t.source_gift_id)", "COALESCE(t.updated_at, t.created_at)")} ORDER BY t.org_id, t.id LIMIT 500`, args);
  const steps = (await query(
    `SELECT t.id, t.org_id, t.donor_id, t.next_step_type, t.next_step_label FROM threads t
      WHERE ${one}t.closed_at IS NULL AND t.next_step_type IN ('thank', 'thank_you_note') AND ${TH.THANKED_SINCE("t.org_id", "t.opening_gift_id", "t.created_at")}
      ORDER BY t.org_id, t.id LIMIT 500`, args)).filter(TP.isThankThread);
  let closed = 0;
  const orgs = [...new Set([...tasks, ...steps].map(r => r.org_id))];
  for (const org of orgs) {
    closed += (await require("../tasks/systemTasks").closeTasks(org, tasks.filter(r => r.org_id === org).map(r => r.id), "its gift is already thanked")).length;
    const mine = steps.filter(r => r.org_id === org);
    const owed = mine.length ? await require("../../shared/numbers/mayAsk").newestOwed(query, org, mine.map(s => s.donor_id)) : new Map();
    const ids = mine.filter(s => !owed.has(s.donor_id)).map(s => s.id);
    if (!ids.length) continue;
    closed += (await run(`UPDATE threads SET closed_at = NOW(), close_kind = 'dismissed', close_reason = ? WHERE org_id = ? AND id = ANY(?::text[]) AND closed_at IS NULL`, [STEP_REASON, org, ids])).changes || 0;
    await run(`UPDATE tasks SET completed_at = COALESCE(completed_at, NOW()), completed_by_name = COALESCE(completed_by_name, 'Steward'), closed_reason = ?
                WHERE org_id = ? AND thread_id = ANY(?::text[]) AND done = 1`, [TASK_REASON, org, ids]);
  }
  return { orgs, closed, detail: `${closed} closed`, counts: { closed } };
}

if (process.env.DISABLE_BACKGROUND_TICKS !== "1") {
  require("../jobs/jobQueue").define("thankedGiftTasks", { everyMs: 60 * 60 * 1000, firstMs: 7 * 60e3, run: () => settleStale() });
}

require("../donors/giftSignals").onThanks({ close, reopen });
module.exports = { close, reopen, settleStale, STEP_REASON, TASK_REASON };
