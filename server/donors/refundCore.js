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
// was is the onFile() (refundOnce.js) the amount was checked against.
"use strict";
const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const toC = v => require("../money/cents").storedCentsOr0(v);
const { newId } = require("../shared/newId");
const { saveOnce } = require("./refundOnce");

async function writeRefund(ctx, { orgId, g, cents, was, day, reason, who, externalId = null, post = true, today = null }) {
  const { query, run, recordGift, recalcPledgePayment } = ctx;
  const netC = was.left - cents, full = netC === 0, refundId = newId("g");
  if (!(cents > 0) || netC < 0) throw new Error("a refund is more than $0 and never more than what is left of the gift");
  const saved = await saveOnce({ orgId, giftId: g.id, was, refundId }, async (books, row) => {
    const w = await recordGift({
      giftId: refundId, orgId, donorId: row.donor_id, amount: -cents / 100, date: day, type: "refund", fundId: g.fund_id || null,
      paymentMethod: g.payment_method || null, pledgeId: g.pledge_id || null, campaign: g.campaign || "", campaignId: g.campaign_id || null,
      notes: `Refund: ${reason}`,
      refundOf: g.id, refundReason: reason, applyInstallment: false, membershipRenewal: false,
      thankYou: false, alreadyThanked: true, defaultFund: false, door: "refund", source: "refund",
      ledgerDescription: `Refund: ${g.donor_name || "gift"}`, actorId: who.id, actorName: who.name,
      ...(externalId ? { externalId, conflict: "external" } : {}), ...(post && books ? {} : { post: false }), ...(today ? { today } : {}),
      deferTriggers: true,   // what follows a refund starts once it is saved, below
    });
    if (w.duplicate) return w;
    await run("UPDATE gifts SET refunded_in_full=? WHERE id=? AND org_id=?", [full, g.id, orgId]);
    await require("../../shared/numbers/donorTotals").recomputeStoredTotals(run, orgId, [row.donor_id]);   // the count reads the mark
    return w;
  });
  if (saved.moved) return { moved: true, now: saved.now, duplicate: false, refundId: null, voided: null, reissued: null, netC: saved.now.left, full: false, words: [] };
  if (saved.w.duplicate) return { moved: false, duplicate: true, refundId: null, voided: null, reissued: null, netC: was.left, full: false, words: [] };
  g = { ...g, donor_id: saved.row.donor_id };
  if (saved.w.eventId) await require("../shared/outbox").relay([saved.w.eventId]).catch(e => console.error("[refund] relay (the sweep will):", e.message));
  if (g.pledge_id) await recalcPledgePayment(g.pledge_id, orgId).catch(() => {});

  // Saved: from here nothing throws (refundAfter.js). What can't be done now is said in the words.
  const { step, settleReceipt } = require("./refundAfter");
  const rc = await settleReceipt(ctx, { orgId, g, refundId, cents, full, day, reason, who, usd }), { voided, reissued } = rc;
  const db = { query, run }, parent = { orgId, kind: "refund", id: refundId, donorId: g.donor_id, who };
  // UNDO-1 item 2: the refund is a write with an Undo, and what it did to the receipt is recorded.
  const kept = await step("its Undo", g.id, async go => {
    if (go > 1 && (await query("SELECT 1 FROM write_effects WHERE org_id=? AND parent_kind='refund' AND parent_id=? AND kind='write'", [orgId, refundId])).length) return true;
    await require("./refundUndo").recordRefund(ctx, { orgId, g, refundId, cents, reason, who, voided, reissued, usd });
    return true;
  });
  // SAFE-4 item 5: a full refund cancels the gift's waiting thank-you task, a partial one notes it; Undo refund reverses either
  // MONEY-2 item 3: the unsent draft thanks for what is left (or is marked, when the words are hers); Undo refund puts it back
  // Both are kept with the refund's Undo, so when that couldn't be written the thank-you is left for her too.
  const thanks = kept && await step("its thank-you", g.id, async () => [
    (await require("./refundThanks").onRefund(db, { orgId, g, refundId, cents, full, leftCents: netC, day, who })).sentence,
    full ? "" : (await require("./refundDraft").onPartialRefund(db, { orgId, giftId: g.id, cents, giftC: toC(g.amount), day, parent })).sentence]);
  return { moved: false, duplicate: false, refundId, voided, reissued, receiptLeft: !!rc.left, netC, full, words: [rc.words,
    kept ? null : "It could not be added to Recent changes.",
    ...(thanks || ["If a thank-you for it is waiting, look at it before it goes: it could not be updated just now."])].filter(Boolean) };
}

module.exports = { writeRefund, usd, toC };
