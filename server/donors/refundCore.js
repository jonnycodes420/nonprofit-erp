// server/donors/refundCore.js · CONNECT-5 item 2. WHAT RECORDING A REFUND WRITES, ONCE.
//
// Taken out of POST /gifts/:id/refund (MONEY-4, refunds.js) so a refund a giving source reports
// (server/connections/sourceRefunds.js) writes exactly what a person's "Record a refund" does: the linked negative row
// through recordGift, the gift's "refunded in full" mark, the pledge and the person's totals, the receipt voided and
// reissued for what remains (made, never emailed), the Undo header, and the thank-you work. The caller holds the
// gift's lock (`gift:<id>`) and has checked the amount against what is left. It never talks to Stripe.
//
// FIX-205: the refund is saved only if the gift is still as the caller read it (refundOnce.js). If it isn't, nothing is
// written and the answer is { moved: true, now }: the caller reads `now` and decides again. The receipt, the Undo and the
// thank-you work come after the save (refundAfter.js), and nothing in them throws: once it is saved, the answer says so.
//
// { orgId, g, cents, was, day, reason, who } and, from a giving source: externalId (the provider's own id for the
// refund), post (false when the gift itself was never posted to the books), today. g is the gift row with donor_name;
// was is the onFile() (refundOnce.js) the amount was checked against. dispute: a bank took it (disputeLoss.js, FIX-207), so nothing
// says staff refunded it, and its line on the timeline is the dispute's own.
"use strict";
const { BANK_TOOK } = require("./giftRemoved");
const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const toC = v => require("../money/cents").storedCentsOr0(v);
const { newId } = require("../shared/newId");
const { onFile, saveOnce } = require("./refundOnce");
const { again, step } = require("./refundAfter");

async function writeRefund(ctx, { orgId, g, cents, was, day, reason, who, externalId = null, post = true, today = null, membership = null, asked = null, dispute = false }) {
  const { query, run, recordGift, recalcPledgePayment } = ctx;
  const netC = was.left - cents, full = netC === 0, refundId = newId("g");
  if (!(cents > 0) || netC < 0) throw new Error("a refund is more than $0 and never more than what is left of the gift");
  const STARTS = require("../core/giftStarts"), TERM = require("../core/renewalBack"), amb = { query, run }, parentOf = row => ({ orgId, kind: "refund", id: refundId, donorId: row.donor_id, who });
  let stopped = {}, term = { kept: null, words: "" };   // FIX-272: what it started, and the membership it paid for
  const saved = await saveOnce({ orgId, giftId: g.id, was, refundId, first: full && !dispute ? () => TERM.turn(amb, orgId, { giftId: g.id }) : null }, async (books, row) => {
    stopped = {}; term = { kept: null, words: "" };
    // A gift the bank took all of asks for no thank-you, and what it started stops (FIX-309, FIX-272), all of it in this one save.
    if (dispute && full) await require("./giftRemoved").removing(require("../db/query").ambientClient(), orgId, g.id, { who, why: BANK_TOOK });
    const w = await recordGift({
      giftId: refundId, orgId, donorId: row.donor_id, amount: -cents / 100, date: day, type: "refund", fundId: row.fund_id || null,
      paymentMethod: g.payment_method || null, pledgeId: g.pledge_id || null, campaign: row.campaign || "", campaignId: row.campaign_id || null,
      notes: dispute ? reason : `Refund: ${reason}`, ...(dispute ? { timeline: false } : {}),
      refundOf: g.id, refundReason: reason, applyInstallment: false, membershipRenewal: false,
      thankYou: false, alreadyThanked: true, defaultFund: false, door: "refund", source: "refund",
      ledgerDescription: `${dispute ? "Dispute lost" : "Refund"}: ${g.donor_name || "gift"}`, actorId: who.id, actorName: who.name,
      ...(externalId ? { externalId, conflict: "external" } : {}), ...(post && books ? {} : { post: false }), ...(today ? { today } : {}),
      deferTriggers: true,   // what follows a refund starts once it is saved, below
    });
    if (w.duplicate) return w;
    await run(require("../../shared/numbers/refunds").REMARK_IN_FULL_SQL, [g.id, orgId]);
    await require("../../shared/numbers/donorTotals").recomputeStoredTotals(run, orgId, [row.donor_id]);   // the count reads the mark
    if (full && !dispute) ({ stopped, term } = await goes(amb, { orgId, g, row, who, membership, asked, parent: parentOf(row), staff: !externalId && !String(who.id).startsWith("system:"), day }));
    return w;
  });
  if (saved.moved) return { moved: true, now: saved.now, duplicate: false, refundId: null, voided: null, reissued: null, netC: saved.now.left, full: false, words: [] };
  if (saved.w.duplicate) return { moved: false, duplicate: true, refundId: null, voided: null, reissued: null, netC: was.left, full: false, words: [] };
  g = { ...g, donor_id: saved.row.donor_id };
  if (saved.w.eventId) await require("../shared/outbox").relay([saved.w.eventId]).catch(e => console.error("[refund] relay (the sweep will):", e.message));
  if (g.pledge_id) await recalcPledgePayment(g.pledge_id, orgId).catch(() => {});

  // Saved: from here nothing throws (refundAfter.js). What can't be done now is said in the words.
  const offFunds = await comesOff(query, orgId, refundId);
  const rc = await settleReceipt(ctx, { orgId, g, refundId, cents, full, day, reason, who, ...(dispute ? { why: `The donor's bank took back ${usd(cents)} on ${day} (dispute lost). Voided by ${who.name}.` } : {}) }), { voided, reissued } = rc;
  const db = { query, run }, parent = { orgId, kind: "refund", id: refundId, donorId: g.donor_id, who };
  // UNDO-1 item 2: the refund is a write with an Undo, and what it did to the receipt is recorded.
  const kept = await step("its Undo", g.id, async go => {
    if (go > 1 && (await query("SELECT 1 FROM write_effects WHERE org_id=? AND parent_kind='refund' AND parent_id=? AND kind='write'", [orgId, refundId])).length) return true;
    await require("./refundUndo").recordRefund(ctx, { orgId, g, refundId, cents, reason, who, voided, reissued, usd, dispute });
    return true;
  });
  // SAFE-4 item 5: a full refund cancels the gift's waiting thank-you task, a partial one notes it; Undo refund reverses either
  // MONEY-2 item 3: the unsent draft thanks for what is left (or is marked, when the words are hers); Undo refund puts it back
  // Both are kept with the refund's Undo, so when that couldn't be written the thank-you is left for her too.
  const thanks = dispute && full ? [] : kept && await step("its thank-you", g.id, async () => [
    (await require("./refundThanks").onRefund(db, { orgId, g, refundId, cents, full, leftCents: netC, day, who, dispute })).sentence,
    full ? "" : (await require("./refundDraft").onPartialRefund(db, { orgId, giftId: g.id, cents, giftC: toC(g.amount), day, parent, dispute })).sentence]);
  return { moved: false, duplicate: false, refundId, voided, reissued, receiptLeft: !!rc.left, receiptSaid: rc.left ? rc.words : "", netC, full, thanksSaid: (thanks || []).filter(Boolean).join(" "),
    words: [offFunds, STARTS.stoppedWords(stopped), term.words, rc.words,
    kept ? null : "It could not be added to Recent changes.",
    ...(thanks || ["If a thank-you for it is waiting, look at it before it goes: it could not be updated just now."])].filter(Boolean) };
}

// FIX-272: in the refund's own transaction, a gift refunded in full stops what it started, and the membership it paid for goes back as she
// answered. What was stopped is kept with the refund, for its Undo (refundUndo.js). Nobody here was asked when the refund came from Stripe or a
// connected company: then the membership stays, and the timeline says so beside what was stopped.
const mayPass = e => /^(40|08|57|55)/.test(e.code || "");   // a busy moment: the whole save is tried again
async function goes(db, { orgId, g, row, who, membership, asked, parent, staff, day }) {
  const STARTS = require("../core/giftStarts"), TERM = require("../core/renewalBack"), WE = require("../effects/writeEffects"), DBQ = require("../db/query");
  let term = { kept: null, words: "" };
  if (membership === "cancel") {
    // The card may be refunded already, so a membership that can't be changed just now never keeps the refund from being saved.
    try { term = await DBQ.aside(() => TERM.settle(db, orgId, g.id, who, asked)); }
    catch (e) {
      if (mayPass(e)) throw e;
      console.error(`[refund] gift ${g.id}: its membership:`, e.message);
      term.words = "The membership it paid for could not be changed just now. Look at it on the person's profile.";
    }
    if (term.kept) await WE.recordKept(db, parent, "membership_back", term.kept);
  } else if (staff && !membership) term.words = await TERM.stillRuns(db, orgId, g.id);   // a membership she wasn't asked about
  // On a savepoint, for the same reason: what can't be stopped just now is said, and the refund is saved.
  let stopped = {};
  try { stopped = await DBQ.aside(() => emailsStop(db, { orgId, g, row, who, parent, staff, day })); }
  catch (e) {
    if (mayPass(e)) throw e;
    console.error(`[refund] gift ${g.id}: what it started:`, e.message);
    stopped = { failed: true };
  }
  return { stopped, term };
}
async function emailsStop(db, { orgId, g, row, who, parent, staff, day }) {
  const STARTS = require("../core/giftStarts"), TERM = require("../core/renewalBack"), WE = require("../effects/writeEffects");
  const stopped = await STARTS.stop(db, orgId, [g.id], who), lines = [];
  if (!staff && row.donor_id) {
    const note = [STARTS.timelineWords(stopped), await TERM.stillRuns(db, orgId, g.id)].filter(Boolean).join(" ");
    const line = note && await require("./timelineLine").writeTimelineLine({ on: db, orgId, donorId: row.donor_id, note, date: day, actorId: who.id, actorName: who.name, metadata: { via: "refund", removed_gift_id: g.id } });
    if (line) lines.push(line.id);
  }
  if (stopped.kept || lines.length) await WE.recordKept(db, parent, "starts_stopped", { ...(stopped.kept || {}), lines });
  return stopped;
}

// FIX-227: "It takes $24 off Meals and $16 off Music.", for a gift split between funds. The parts every report reads; null for
// a gift on one fund, and when they can't be read just now (the gift's history shows them).
async function comesOff(query, orgId, refundId) {
  try {
    const parts = ((await require("../../shared/numbers/fundLines").partsFor(query, orgId, [refundId])).get(refundId) || []).filter(p => p.cents);
    const said = parts.map(p => `${usd(Math.abs(p.cents))} off ${p.fundName}`);
    return said.length ? `It takes ${said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}` : said[0]}.` : null;
  } catch (e) { console.error(`[refund] ${refundId}: what each fund gave back:`, e.message); return null; }
}

// The gift's one receipt that isn't void, and whether it was made after that refund.
const liveReceipt = async (query, orgId, giftId, refundId = null) => (await query(
  `SELECT id, receipt_number, amount, created_at >= (SELECT created_at FROM gifts WHERE id=? AND org_id=?) AS since
     FROM receipts WHERE gift_id=? AND org_id=? AND type='gift' AND voided_at IS NULL`, [refundId, orgId, giftId, orgId]))[0];

// The gift's receipt: voided, and issued again for what is left. The new one and the void of the old one are saved together
// (issueGiftReceipt's `replaces`), so the donor is never between the two: a receipt that couldn't be updated still stands, and
// its own line offers "Void and reissue" (server/receipts/drift.js).
// Undo refund uses it too (FIX-207 item 5), with its own `why` and `undone`: there is no refund row any more, so a receipt that
// already says what is left stands, and a gift whose receipt a later refund only voided is given one again.
// { voided, reissued, words, left }: what became of the receipt, and whether it is left for a person to put right.
async function settleReceipt(ctx, { orgId, g, refundId = null, cents, full, day, reason, who, undone = false, why: given = null }) {
  const { query, run, issueGiftReceipt } = ctx;
  let old = null;
  const named = r => ({ id: r.id, number: r.receipt_number });
  const issued = r => ({ ...named(r), cents: toC(r.amount) });
  for (let go = 1; ; go++) {
    try {
      // The gift as it is now, not as it was saved: another refund of it may have been saved since.
      const now = await onFile(query, orgId, g.id);
      const rc = await liveReceipt(query, orgId, g.id, refundId);
      if (!rc && !undone) return { voided: old && named(old), reissued: null, words: old ? `Receipt #${old.receipt_number} is void.` : null };
      // Already made for what is left: by a try before this one whose answer was lost, or by the other refund.
      if (rc && (rc.since || undone) && toC(rc.amount) === now.left) return old && old.id !== rc.id ? said(old, rc) : { voided: null, reissued: null, words: null };
      old = rc;
      const why = given ? given : undone ? `The ${usd(cents)} refund was undone on ${day} (${reason}) by ${who.name}.` : `Refunded ${usd(cents)} on ${day} (${reason}). Voided by ${who.name}.`;
      const letGo = words => run("UPDATE receipts SET voided_at=NOW(), void_reason=? WHERE id=? AND org_id=? AND voided_at IS NULL", [words, rc.id, orgId]);
      if (now.left > 0) {
        const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
        const [d] = await query("SELECT * FROM donors WHERE id=? AND org_id=?", [now.row.donor_id, orgId]);
        const r = await issueGiftReceipt({ ...g, ...now.row, amount: now.left / 100, refund_net: true, refunded_in_full: false }, o, d,
          { send: false, by: who, manual: true, ...(rc ? { replaces: { id: rc.id, letGo: n => letGo(`${why} Reissued as #${n} for ${usd(now.left)}.`) } } : {}) });
        if (r && r.created) return rc ? said(rc, r.receipt) : { voided: null, reissued: issued(r.receipt), words: `Receipt #${r.receipt.receipt_number} for ${usd(toC(r.receipt.amount))} is ready.` };
        if (r && (r.skipped === "gift_changed" || r.skipped === "gift_removed")) throw new Error(r.skipped);   // read it again
      }
      // Nothing is left, or this gift can't have a receipt now: the old one is only voided.
      if (!rc) return { voided: null, reissued: null, words: null };
      await letGo(why);
      return { voided: named(rc), reissued: null, words: `Receipt #${rc.receipt_number} is void.` };
    } catch (e) { console.error(`[refund] gift ${g.id}: its receipt, try ${go}:`, e.message); if (!await again(e, go)) break; }
  }
  return { voided: null, reissued: null, left: true, words: old
    ? `Receipt #${old.receipt_number} could not be updated just now, so it still says ${usd(toC(old.amount))}. Use "${full ? "Void this receipt" : "Void and reissue"}" beside it on the Giving tab.`
    : "Its receipt could not be checked just now. Look at it on the Giving tab." };

  function said(was, is) { return { voided: named(was), reissued: issued(is), words: `Receipt #${was.receipt_number} is void, and #${is.receipt_number} for ${usd(toC(is.amount))} is ready.` }; }
}

module.exports = { writeRefund, settleReceipt, liveReceipt, usd, toC };
