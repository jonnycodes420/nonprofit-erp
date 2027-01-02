// server/thanks/thankPair.js · MONEY-3 item 6. A THANK-YOU'S TASK AND ITS DRAFT MOVE TOGETHER.
//
// Fleet (8 to 9 Dec): "Marking the task done leaves the gift unthanked in the queue (W138); deleting a
// pledge-payment gift removes the Next step while its draft remains (W150); marking a donor deceased cancels
// the task but the draft still waits (W151)." A gift's thank-you is two rows: the task (or the Thread step
// "Send thank-you note") that asks a person to do it, and the drafted words in the thank-you queue
// (thank_you_drafts). Each door moved one of them. The one rule, here, read by every door:
//
//   · the task is done (Tasks, the profile, Home's Thread, the Calendar, bulk Done): she is asked whether the
//     thank-you went another way. Yes ('elsewhere', also what a door that does not ask means by Done): the
//     gifts the thank-you was for are thanked (shared/numbers/thanks.js THANKED, as Acknowledgments' Mark
//     thanked does) and the draft leaves the queue. "No thank-you needed" ('not_needed'): the draft leaves
//     the queue and the gift stays not thanked (Acknowledgments' Skipped list can bring it back). Undo of the
//     tick puts both back (write_effects under the tick's own header);
//   · the gift is deleted: a draft that thanked for it alone goes with it and its step (the foreign key
//     cascades). A draft that also thanked for the day's other gifts (also_gift_ids) stays, no longer thanks
//     for the removed gift and says so, and its thank-you step stays with it: when the delete closed the step
//     (W150: "removes the Next step while its draft remains"), the step opens again for the gift the draft
//     now names. The delete's Undo puts both back as they were;
//   · the person is marked deceased: every open draft of theirs leaves the queue (retired_reason
//     'deceased'), their gift thank-you tasks close with the asks (server/donors/deceased.js), and
//     "Undo: they're not deceased" brings the drafts back.
// A retired draft is stamped skipped (skipped_at), which every reader of thank_you_drafts already leaves
// out, and carries retired_reason, so an Undo takes back only what this rule did.
"use strict";

const WE = require("../effects/writeEffects");
const GSIG = require("../donors/giftSignals");   // SIGNALS-1
const { AWAITING } = require("../../shared/numbers/thanks");
const { usd: GT_USD } = require("../../shared/numbers/giftText");
const { NET_AMOUNT } = require("../../shared/numbers/refunds");

const THANK_TYPES = ["thank", "thank_you_note"];
// thankYouOnce.js's own label rule ({0,1} for `?`, which the query layer reads as a parameter).
const THANK_LABEL = "^(call to ){0,1}(say |send ){0,1}(a ){0,1}(personal ){0,1}thank";
const ANSWERS = ["elsewhere", "not_needed"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : ""; };
const toC = v => Math.round((Number(v) || 0) * 100);
const answerOf = v => (ANSWERS.includes(String(v || "")) ? String(v) : "elsewhere");
const DRAFT_OPEN = "sent_at IS NULL AND skipped_at IS NULL";
// The columns this rule writes on a draft, and on a gift, for write_effects to put back.
const DRAFT_SKIP = d => ({ skipped_at: d.skipped_at || null, skipped_by: d.skipped_by || null, skipped_by_name: d.skipped_by_name || null,
  retired_reason: d.retired_reason || null });
const DRAFT_GIFTS = d => ({ gift_id: d.gift_id, also_gift_ids: d.also_gift_ids || null, amount_note: d.amount_note || null, amount_note_kind: d.amount_note_kind || null });
const GIFT_BEFORE = g => ({ thanked_at: g.thanked_at || null, acknowledgement_sent: g.acknowledgement_sent === true,   // ACK-READ-OK: Undo puts the gift back exactly as it was
  acknowledgement_sent_at: g.acknowledgement_sent_at || null, acknowledged_by: g.acknowledged_by || null, acknowledged_by_name: g.acknowledged_by_name || null });   // ACK-READ-OK: (the same snapshot)

// Is this a thank-you step? (a thread row, or null)
const isThankThread = th => !!th && (THANK_TYPES.includes(String(th.next_step_type || "")) || new RegExp(THANK_LABEL, "i").test(String(th.next_step_label || "")));

// The thank-you a task or a Thread step stands for: { donorId, gifts: [{ id, cents, date }], drafts: [rows] },
// or null when it is not a gift's thank-you, or nothing about it still waits. `task` is a tasks row; or
// `threadId` names the step.
async function pairOf(query, orgId, { task = null, threadId = null }) {
  const thId = threadId || (task && task.thread_id) || null;
  const [th] = thId ? await query("SELECT id, donor_id, next_step_type, next_step_label, opening_gift_id FROM threads WHERE id=? AND org_id=?", [thId, orgId]) : [];
  const thank = isThankThread(th);
  const taskThank = !!task && (!!task.thanks_gift_id || (!!task.source_gift_id && String(task.created_by || "") === "system:workflow:instant_gift_thanks"));
  if (!thank && !taskThank) return null;
  const donorId = (task && task.donor_id) || (th && th.donor_id) || null;
  if (!donorId) return null;
  // FIX-285: a step thanks for the gift its card names (server/tasks/thankGift.js), never for the one that happened to open it.
  const named = thank ? (await require("./stepGift").newestForStep(query, orgId, [donorId])).get(donorId) : null;
  const want = named || (task && (task.thanks_gift_id || task.source_gift_id)) || (th && th.opening_gift_id) || null;
  const waiting = id => query(`SELECT g.id, g.amount, LEFT(g.date, 10) AS date FROM gifts g WHERE g.org_id=? AND g.id=? AND ${AWAITING("g")}`, [orgId, id]);
  let [g] = want ? await waiting(want) : [];
  // A Thank step names the person's newest gift still waiting (server/tasks/thankGift.js), so it thanks for that one.
  if (!g && thank) [g] = await query(`SELECT g.id, g.amount, LEFT(g.date, 10) AS date FROM gifts g WHERE g.org_id=? AND g.donor_id=? AND ${AWAITING("g")}
      AND COALESCE(g.is_sample, false) = false ORDER BY g.date DESC NULLS LAST, g.created_at DESC LIMIT 1`, [orgId, donorId]);
  if (!g) return null;
  const drafts = await query(`SELECT * FROM thank_you_drafts WHERE org_id=? AND (gift_id=? OR ? = ANY(COALESCE(also_gift_ids, ARRAY[]::text[]))) AND ${DRAFT_OPEN}`, [orgId, g.id, g.id]);
  // The draft thanks for the day's gifts together: the thank-you that went another way thanked for all of them.
  const ids = [...new Set([g.id, ...drafts.flatMap(d => [d.gift_id, ...(d.also_gift_ids || [])])])];
  const gifts = await query(`SELECT g.id, ${NET_AMOUNT("g")} AS amount, LEFT(g.date, 10) AS date FROM gifts g WHERE g.org_id=? AND g.id = ANY(?::text[]) AND ${AWAITING("g")}
      ORDER BY g.date, g.created_at`, [orgId, ids]);
  return { donorId, gifts: gifts.map(x => ({ id: x.id, cents: toC(x.amount), date: x.date })), drafts };
}

// "the $30 gift on Dec 9, 2026" / "the $30 and $15 gifts on Dec 9, 2026"
function giftWords(gifts) {
  const days = [...new Set(gifts.map(x => x.date))];
  const amounts = gifts.map(x => GT_USD(x.cents));
  const list = amounts.length <= 1 ? amounts[0] : `${amounts.slice(0, -1).join(", ")} and ${amounts[amounts.length - 1]}`;
  return `the ${list} gift${gifts.length === 1 ? "" : "s"}${days.length === 1 && days[0] ? ` on ${dayWords(days[0])}` : ""}`;
}

// The question a Done asks first: { ask: false } or { ask: true, title, sentence, yes, alt }.
async function question(query, orgId, { task = null, threadId = null, name = null }) {
  const p = await pairOf(query, orgId, { task, threadId });
  if (!p || !p.gifts.length) return { ask: false };
  const who = name || "them";
  return { ask: true, title: `Was ${who} thanked?`, gifts: p.gifts.length, drafts: p.drafts.length,
    sentence: `Did the thank-you for ${giftWords(p.gifts)} go another way? Marking this done takes `
      + `${p.drafts.length ? "its draft out of the thank-you queue" : "the gift off the thank-you list"} too.`,
    yes: "Yes, they were thanked", alt: "No thank-you needed" };
}

// After a thank-you task or step was marked done. `parent` is the Done's own write_effects header
// ({ orgId, kind, id, donorId, who }), so the Done's Undo takes this back (afterUndone).
async function afterDone(db, { orgId, task = null, threadId = null, answer, who, parent }) {
  const p = await pairOf(db.query, orgId, { task, threadId });
  if (!p) return { thanked: 0, retired: 0, sentence: "" };
  const how = answerOf(answer);
  let thanked = 0, retired = 0;
  if (how === "elsewhere") {
    // "Who thanked them" is read by a person: their name, not the login the actor stamp carries.
    const [u] = await db.query("SELECT name FROM users WHERE id=?", [who.id]);
    const signed = (u && u.name) || who.name || null;
    await require("../../shared/numbers/thanks").moveOldLetter(db.run, orgId, p.gifts.map(x => x.id));   // FIX-156: before the Undo's copy is taken
    for (const x of p.gifts) {
      const [g] = await db.query("SELECT * FROM gifts WHERE id=? AND org_id=?", [x.id, orgId]);
      if (!g) continue;
      await WE.record(db, parent, { kind: "gift_thanked", table: "gifts", rowId: g.id, before: GIFT_BEFORE(g) });
      await GSIG.thanked(orgId, g.id, { id: who.id, name: signed }, () => db.run(`UPDATE gifts SET acknowledgement_sent=true, acknowledgement_sent_at=COALESCE(acknowledgement_sent_at, NOW()), thanked_at=COALESCE(thanked_at, NOW()),
                      acknowledged_by=COALESCE(acknowledged_by, ?), acknowledged_by_name=COALESCE(acknowledged_by_name, ?) WHERE id=? AND org_id=?`,
        [who.id, signed, g.id, orgId]), { keepTask: task && task.id, keepThread: threadId || (task && task.thread_id) });   // FIX-70: the one she ticked is its own Done
      thanked++;
    }
  }
  for (const d of p.drafts) retired += await retireDraft(db, { orgId, d, reason: how === "elsewhere" ? "thanked_elsewhere" : "not_needed", who, parent });
  // FIX-285: "No thank-you needed" is kept, and so is the thank-you of the other gifts the step stood for. Both go back with this Done.
  if (how === "not_needed") await WE.recordMany(db, parent, p.gifts.map(x => ({ id: parent.id, donorId: p.donorId, kind: "thanks_declined", table: "gifts", rowId: x.id })));
  const step = threadId || (task && task.thread_id);
  if (step) for (const id of await require("./contactStep").rest(orgId, p.donorId, step, p.gifts.map(x => x.id), who))
    await WE.record(db, parent, { kind: "thank_you_kept", table: "tasks", rowId: id });
  const words = giftWords(p.gifts);
  return { thanked, retired, answer: how,
    sentence: how === "elsewhere" ? `Thanked for ${words}${retired ? "; its draft left the thank-you queue" : ""}.`
      : `No thank-you for ${words}${retired ? "; its draft left the thank-you queue" : ""}.` };
}

// FIX-285: the other gift's task goes while it is still to do; "No thank-you needed" is only a note.
WE.takeBack({
  thank_you_kept: async (db, e) => {
    const r = await db.run("UPDATE tasks SET voided_at=NOW(), voided_reason='undone', updated_at=NOW() WHERE id=? AND org_id=? AND voided_at IS NULL AND COALESCE(done, 0) = 0", [e.row_id, e.org_id]);
    return r && r.changes ? { ok: true } : { ok: false, why: "it was finished since" };
  },
  thanks_declined: async () => ({ ok: true }),
});
// The Done's Undo: what afterDone wrote under that header goes back (a draft only while unsent).
async function afterUndone(db, orgId, parent, who) {
  const back = await WE.reverse(db, orgId, { parentKind: parent.kind, parentId: parent.id }, who, { kinds: ["gift_thanked", "draft_retired", "thanks_declined", "thank_you_kept"], reason: "Undo" });
  const gifts = back.filter(r => r.kind === "gift_thanked" && r.ok).map(r => r.rowId);
  if (gifts.length) await require("../../shared/numbers/thanks").keepWritten(db.run, orgId, gifts);   // FIX-156: a receipt or a tax letter made since keeps its mark
  await GSIG.unthanked(orgId, gifts, who);   // FIX-70: another task the same thanks closed
  return back;
}

// A task ticked (done 1) or unticked (done 0), by any door (POST /tasks/:id/complete, bulk Done). `answer` is
// the Done's question answered ('elsewhere' | 'not_needed'); a door that does not ask means 'elsewhere'.
async function onTick(db, { orgId, taskId, done, answer = null, who }) {
  const [t] = await db.query("SELECT * FROM tasks WHERE id=? AND org_id=?", [taskId, orgId]);
  if (!t) return null;
  const parent = { orgId, kind: "task_done", id: t.id, donorId: t.donor_id || null, who };
  return done ? afterDone(db, { orgId, task: t, answer, who, parent }) : afterUndone(db, orgId, parent, who);
}

async function retireDraft(db, { orgId, d, reason, who, parent = null }) {
  if (parent) await WE.record(db, parent, { kind: "draft_retired", table: "thank_you_drafts", rowId: d.id, before: DRAFT_SKIP(d) });
  const r = await db.run(`UPDATE thank_you_drafts SET skipped_at=NOW(), skipped_by=?, skipped_by_name=?, retired_reason=? WHERE id=? AND org_id=? AND ${DRAFT_OPEN}`,
    [who.id, who.name || null, reason, d.id, orgId]);
  return Number(r && r.changes) || 0;
}

// Inside a gift delete's transaction, BEFORE the gift row goes and AFTER the delete closed the steps the gift
// opened (its own thank-you step, and a journey's it started). `db` is the transaction's { query, run }; `snap`
// is the delete's snapshot (server/donors/giftDeleteUndo.js), which keeps each draft and step as it was so the
// delete's Undo puts them back (restoreAfterDelete). Each open draft that thanked for the gift:
//   · thanked for this gift alone: the foreign key's cascade takes it, as the delete closed its step (and the
//     Undo's snapshot brings both back);
//   · also thanked for the day's other gifts: it stays, thanks for them only, and says so (it moves to the day's
//     next gift when the removed one was its own). Those gifts still wait for thanks, so their thank-you step
//     stays too: when the delete closed it (it was opened by the removed gift, fleet W150 "removes the Next step
//     while its draft remains"), it opens again for the gift the draft now names.
async function onGiftDelete(db, { orgId, giftId, who, snap, why = null, closedThreadIds = [] }) {
  const drafts = await db.query(`SELECT * FROM thank_you_drafts WHERE org_id=? AND (gift_id=? OR ? = ANY(COALESCE(also_gift_ids, ARRAY[]::text[]))) AND ${DRAFT_OPEN}`,
    [orgId, giftId, giftId]);
  if (!drafts.length) return { changed: 0, reopened: 0 };
  // This gift, and the day's other gifts still on file: also_gift_ids has no foreign key, and a card refund in full or a
  // lost dispute took a gift off file without passing here until FIX-61 (server/donors/giftRemoved.js), and
  // older drafts still name those. Held in id order, so two removals on one day wait for each other.
  const onFile = new Map((await db.query("SELECT id, amount, LEFT(date, 10) AS date FROM gifts WHERE org_id=? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE",
    [orgId, [...new Set([giftId, ...drafts.flatMap(d => d.also_gift_ids || [])])]])).map(g => [g.id, g]));
  const gone = onFile.get(giftId);
  // The thank-you steps this delete closed: the gift's own (closed in this transaction, NOW() is its start) and a journey's.
  const closed = (await db.query(`SELECT id, donor_id, next_step_type, next_step_label, opening_gift_id FROM threads WHERE org_id=? AND close_reason='gift_deleted'
      AND closed_at = NOW() AND (opening_gift_id=? OR id = ANY(?::text[]))`, [orgId, giftId, closedThreadIds])).filter(isThankThread);
  let changed = 0, reopened = 0;
  for (const d of drafts) {
    const also = (d.also_gift_ids || []).filter(id => id !== giftId && onFile.has(id));
    if (d.gift_id === giftId && !also.length) continue;
    // A draft names one gift (unique per org): move it only to a gift with no draft of its own. A gift that has one is
    // already thanked by it, so with none free this draft goes with the removed gift, as a lone gift's does.
    let own = d.gift_id, rest = also;
    if (d.gift_id === giftId) {
      const taken = new Set((await db.query("SELECT gift_id FROM thank_you_drafts WHERE org_id=? AND gift_id = ANY(?::text[])", [orgId, also])).map(r => r.gift_id));
      own = also.find(id => !taken.has(id));
      if (!own) continue;
      rest = also.filter(id => id !== own);
    }
    if (snap) (snap.thankDrafts = snap.thankDrafts || []).push({ id: d.id, before: DRAFT_GIFTS(d) });
    const bank = why === require("../donors/giftRemoved").BANK_TOOK;   // FIX-207: that gift is still on file, with nothing left of it
    const note = gone ? `Changed after ${bank ? "a lost dispute" : "a gift was removed"}: the ${GT_USD(toC(gone.amount))} gift${gone.date ? ` of ${dayWords(gone.date)}` : ""} ${bank ? "was taken back by the bank" : "is no longer on file"}, so this no longer thanks for it.` : null;
    await db.run(`UPDATE thank_you_drafts SET gift_id=?, also_gift_ids=?::text[], amount_note=COALESCE(?, amount_note), amount_note_kind=COALESCE(?, amount_note_kind)
                   WHERE id=? AND org_id=? AND ${DRAFT_OPEN}`, [own, rest, note, note ? "restated" : null, d.id, orgId]);
    changed++;
    const th = closed.find(t => t.donor_id === d.donor_id);
    if (!th) continue;
    const [other] = await db.query("SELECT id FROM threads WHERE org_id=? AND donor_id=? AND closed_at IS NULL", [orgId, d.donor_id]);
    if (other) continue;   // another step is open for them already (one open step per person)
    await openForGift(db, orgId, th, own, snap);
    closed.splice(closed.indexOf(th), 1);
    reopened++;
  }
  return { changed, reopened };
}

// A thank-you step the removal closed opens again, for another gift of theirs that still waits (FIX-309: giftThanks.js too).
// A label that names the removed gift's amount ("Call to thank for the $120 gift", routes/capture.js) lets go of it.
async function openForGift(db, orgId, th, giftId, snap) {
  const label = String(th.next_step_label || "").replace(/^Call to thank for the \$[\d,.]+ gift$/, "Call to thank them");
  if (snap) (snap.thankSteps = snap.thankSteps || []).push({ id: th.id, openingGiftId: th.opening_gift_id, label: th.next_step_label });
  await db.run("UPDATE threads SET closed_at=NULL, close_kind=NULL, close_reason=NULL, opening_gift_id=?, next_step_label=? WHERE id=? AND org_id=?", [giftId, label, th.id, orgId]);
  await db.run("UPDATE tasks SET source_gift_id=?, voided_at=NULL, voided_reason=NULL WHERE org_id=? AND thread_id=? AND COALESCE(done, 0) = 0", [giftId, orgId, th.id]);
}

// The delete's Undo, after the gift row is back: each draft the delete changed is as it was (while unsent), and a
// thank-you step it kept open names the restored gift again.
async function restoreAfterDelete(db, orgId, snap) {
  for (const x of (snap && snap.thankDrafts) || []) {
    const b = x.before;
    await db.run(`UPDATE thank_you_drafts SET gift_id=?, also_gift_ids=?::text[], amount_note=?, amount_note_kind=? WHERE id=? AND org_id=? AND sent_at IS NULL`,
      [b.gift_id, b.also_gift_ids, b.amount_note, b.amount_note_kind, x.id, orgId]);
  }
  for (const s of (snap && snap.thankSteps) || []) {
    await db.run("UPDATE threads SET opening_gift_id=?, next_step_label=COALESCE(?, next_step_label) WHERE id=? AND org_id=?", [s.openingGiftId, s.label || null, s.id, orgId]);
    await db.run("UPDATE tasks SET source_gift_id=? WHERE org_id=? AND thread_id=?", [s.openingGiftId, orgId, s.id]);
  }
}

// Marking a person deceased (inside its transaction; `db` the transaction's). Answers the retired draft ids,
// which the mark keeps for its Undo (restoreForPerson).
async function retireForPerson(db, { orgId, donorId, who }) {
  const rows = await db.query(`UPDATE thank_you_drafts SET skipped_at=NOW(), skipped_by=?, skipped_by_name=?, retired_reason='deceased'
                                WHERE org_id=? AND donor_id=? AND ${DRAFT_OPEN} RETURNING id`, [who.id, who.name || null, orgId, donorId]);
  return rows.map(r => r.id);
}
async function restoreForPerson(db, { orgId, ids }) {
  if (!ids || !ids.length) return 0;
  const r = await db.run(`UPDATE thank_you_drafts SET skipped_at=NULL, skipped_by=NULL, skipped_by_name=NULL, retired_reason=NULL
                           WHERE org_id=? AND id = ANY(?::text[]) AND retired_reason='deceased' AND sent_at IS NULL`, [orgId, ids]);
  return Number(r && r.changes) || 0;
}

// SQL: task `t` is a gift's thank-you task (closed with a death, as the asks are).
const THANK_TASK = (t = "t") => `(${t}.thanks_gift_id IS NOT NULL OR (${t}.source_gift_id IS NOT NULL AND ${t}.created_by = 'system:workflow:instant_gift_thanks'))`;

// GET /tasks/:id/thanks-pair and GET /threads/:id/thanks-pair: the question a Done asks first (lib/thanksPair.js).
function register(app, { query, wrap, requireAuth }) {
  const nameOf = async (orgId, donorId) => donorId ? ((await query("SELECT name FROM donors WHERE id=? AND org_id=?", [donorId, orgId]))[0] || {}).name || null : null;
  const first = n => String(n || "").trim().split(/\s+/)[0] || null;
  app.get("/tasks/:id/thanks-pair", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const [t] = await query("SELECT * FROM tasks WHERE id=? AND org_id=? AND voided_at IS NULL", [req.params.id, orgId]);
    if (!t) return res.status(404).json({ error: "Task not found" });
    if (t.done === 1 || t.done === true) return res.json({ ask: false });
    res.json(await question(query, orgId, { task: t, name: first(await nameOf(orgId, t.donor_id)) }));
  }));
  app.get("/threads/:id/thanks-pair", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const [th] = await query("SELECT id, donor_id, closed_at FROM threads WHERE id=? AND org_id=?", [req.params.id, orgId]);
    if (!th) return res.status(404).json({ error: "not_found" });
    if (th.closed_at) return res.json({ ask: false });
    res.json(await question(query, orgId, { threadId: th.id, name: first(await nameOf(orgId, th.donor_id)) }));
  }));
}

module.exports = { pairOf, question, afterDone, afterUndone, onTick, onGiftDelete, openForGift, restoreAfterDelete, retireForPerson, restoreForPerson,
  retireDraft, register, isThankThread, giftWords, THANK_TASK, ANSWERS };
