// server/donors/refundFacts.js · QBO-2 items 3 and 4. WHAT STRIPE SAYS ABOUT A GIFT AFTER IT WAS GIVEN, KEPT ON FILE.
//
// A refund Stripe reports comes off the gift, or deletes it, and the gift row keeps no trace of it. It is kept here in the
// same transaction, so QuickBooks can be told once (server/qbo/entries.js). And the day a gift's payout reached the bank.
"use strict";
const { query, run, queryTx, runTx } = require("../../db");
const { newId } = require("../shared/newId");
const { storedCentsOr0 } = require("../money/cents");
const BY = { id: "system:stripe-webhook", name: "Stripe (online)" };
const whole = v => Math.round(Number(v || 0));

// `totalCents` is everything refunded on the charge so far; what is kept is the part not already on file, so a redelivered
// event adds nothing. `tx` is the caller's transaction.
async function noteStripeRefund(tx, { orgId, giftId, pi, totalCents, day, source = "stripe_refund" }) {
  const [had] = await queryTx(tx,
    `SELECT (SELECT COALESCE(SUM(cents), 0) FROM gift_refund_facts WHERE org_id=$1 AND gift_id=$2 AND reversed_at IS NULL)
          + (SELECT COALESCE(SUM(-ROUND(r.amount * 100)), 0) FROM gifts r WHERE r.org_id=$1 AND r.refund_of=$2) AS back`, [orgId, giftId]);
  const cents = whole(totalCents) - whole(had.back);
  if (!(cents > 0)) return null;
  const id = newId("grf");
  await runTx(tx, `INSERT INTO gift_refund_facts (id,org_id,gift_id,stripe_payment_id,cents,refunded_on,source,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [id, orgId, giftId, pi, cents, day, source, BY.id, BY.name]);
  return id;
}
// A dispute lost gives back everything that was left of gift `g`.
async function noteDisputeLost(tx, { orgId, g, pi, day }) {
  const [had] = await queryTx(tx, "SELECT COALESCE(SUM(cents), 0) AS back FROM gift_refund_facts WHERE org_id=$1 AND gift_id=$2 AND reversed_at IS NULL", [orgId, g.id]);
  return noteStripeRefund(tx, { orgId, giftId: g.id, pi, totalCents: storedCentsOr0(g.amount) + whole(had.back), day, source: "stripe_dispute" });
}
// Won on appeal: the money came back, so it is no refund any more.
const disputeReversed = (orgId, giftId) => run("UPDATE gift_refund_facts SET reversed_at=NOW() WHERE org_id=$1 AND gift_id=$2 AND source='stripe_dispute' AND reversed_at IS NULL", [orgId, giftId]);

// `byPayment`: payment intent → { ref, day }. A gift in a payout reached the bank that day, unless somebody already said when.
async function markPaidOut(orgId, byPayment) {
  const pis = [...byPayment.keys()];
  if (!pis.length) return;
  await run(`UPDATE gifts g SET deposit_ref = x.ref, deposited_on = x.day FROM unnest(?::text[], ?::text[], ?::text[]) AS x(pi, ref, day)
              WHERE g.org_id = ? AND g.stripe_payment_id = x.pi AND COALESCE(g.deposit_ref, '') = '' AND COALESCE(g.deposited_on, '') = '' AND g.import_id IS NULL`,
    [pis, pis.map(p => byPayment.get(p).ref), pis.map(p => byPayment.get(p).day), orgId]);
}
const stripeAccountOf = async orgId => { const [o] = await query("SELECT stripe_account_id FROM orgs WHERE id=?", [orgId]); return (o && o.stripe_account_id) || null; };

module.exports = { noteStripeRefund, noteDisputeLost, disputeReversed, markPaidOut, stripeAccountOf };
