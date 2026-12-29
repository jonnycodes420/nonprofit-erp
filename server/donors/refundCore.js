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
// thank-you work come after the save.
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
  const { query, run, recordGift, recalcPledgePayment, issueGiftReceipt } = ctx;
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

  // The receipt: voided, and reissued for what remains.
  let voided = null, reissued = null;
  const [rc] = await query("SELECT id, receipt_number, amount FROM receipts WHERE gift_id=? AND org_id=? AND type='gift' AND voided_at IS NULL", [g.id, orgId]);
  if (rc) {
    const why = `Refunded ${usd(cents)} on ${day} (${reason}). Voided by ${who.name}.`;
    await run("UPDATE receipts SET voided_at=NOW(), void_reason=? WHERE id=? AND org_id=? AND voided_at IS NULL", [why, rc.id, orgId]);
    voided = { id: rc.id, number: rc.receipt_number };
    if (netC > 0) {
      const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
      const [d] = await query("SELECT * FROM donors WHERE id=? AND org_id=?", [g.donor_id, orgId]);
      const r = await issueGiftReceipt({ ...g, amount: netC / 100, refund_net: true, refunded_in_full: false }, o, d, { send: false, by: who, manual: true });
      if (r && r.receipt) {
        reissued = { id: r.receipt.id, number: r.receipt.receipt_number, cents: toC(r.receipt.amount) };
        await run("UPDATE receipts SET void_reason=? WHERE id=? AND org_id=?", [`${why} Reissued as #${r.receipt.receipt_number} for ${usd(netC)}.`, rc.id, orgId]);
      }
    }
  }
  // UNDO-1 item 2: the refund is a write with an Undo, and what it did to the receipt is recorded.
  await require("./refundUndo").recordRefund(ctx, { orgId, g, refundId, cents, reason, who, voided, reissued, usd });
  // SAFE-4 item 5: a full refund cancels the gift's waiting thank-you task, a partial one notes it; Undo refund reverses either
  const thanks = await require("./refundThanks").onRefund({ query, run }, { orgId, g, refundId, cents, full, leftCents: netC, day, who });
  // MONEY-2 item 3: the unsent draft thanks for what is left (or is marked, when the words are hers); Undo refund puts it back
  const drafted = full ? { sentence: "" } : await require("./refundDraft").onPartialRefund({ query, run },
    { orgId, giftId: g.id, cents, giftC: toC(g.amount), day, parent: { orgId, kind: "refund", id: refundId, donorId: g.donor_id, who } });
  return { moved: false, duplicate: false, refundId, voided, reissued, netC, full, words: [
    voided ? (reissued ? `Receipt #${voided.number} is void, and #${reissued.number} for ${usd(reissued.cents)} is ready.` : `Receipt #${voided.number} is void.`) : null,
    thanks.sentence || null, drafted.sentence || null] };
}

module.exports = { writeRefund, usd, toC };
