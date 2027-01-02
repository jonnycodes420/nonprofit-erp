// server/donors/refundFacts.js · QBO-2 items 3 and 4. WHAT STRIPE SAYS ABOUT A GIFT AFTER IT WAS GIVEN, KEPT ON FILE.
//
// A refund Stripe reports comes off the gift, or deletes it, and the gift row keeps no trace of it. It is kept here in the
// same transaction, so QuickBooks can be told once (server/qbo/entries.js). And the day a gift's payout reached the bank.
"use strict";
const { query, run, queryTx, runTx } = require("../../db");
const { newId } = require("../shared/newId");
const { ON_FILE_SQL } = require("../../shared/numbers/refundFacts");
const { storedCentsOr0 } = require("../money/cents");
const BY = { id: "system:stripe-webhook", name: "Stripe (online)" };
const whole = v => Math.round(Number(v || 0));
const onFile = async (tx, orgId, giftId) => { const [r] = await queryTx(tx, ON_FILE_SQL, [orgId, giftId, orgId, giftId]); return { facts: whole(r.facts), rows: whole(r.rows) }; };

// `totalCents` is everything refunded on the charge so far; what is kept is the part not already on file, so a redelivered
// event adds nothing. `tx` is the caller's transaction.
async function noteStripeRefund(tx, { orgId, giftId, pi, totalCents, day, source = "stripe_refund" }) {
  const had = await onFile(tx, orgId, giftId), cents = whole(totalCents) - had.facts - had.rows;
  if (!(cents > 0)) return null;
  const id = newId("grf");
  await runTx(tx, `INSERT INTO gift_refund_facts (id,org_id,gift_id,stripe_payment_id,cents,refunded_on,source,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [id, orgId, giftId, pi, cents, day, source, BY.id, BY.name]);
  return id;
}
// A dispute lost gives back everything that was left of gift `g`.
async function noteDisputeLost(tx, { orgId, g, pi, day }) {
  const had = await onFile(tx, orgId, g.id);
  return noteStripeRefund(tx, { orgId, giftId: g.id, pi, totalCents: storedCentsOr0(g.amount) + had.facts, day, source: "stripe_dispute" });
}
// Won on appeal: the money came back, so it is no refund any more.
const disputeReversed = (orgId, giftId) => run("UPDATE gift_refund_facts SET reversed_at=NOW() WHERE org_id=$1 AND gift_id=$2 AND source='stripe_dispute' AND reversed_at IS NULL", [orgId, giftId]);

// `byPayment`: payment intent → { ref, day }. A gift in a payout reached the bank that day, unless somebody already said when.
// Returns how many gifts it marked.
async function markPaidOut(orgId, byPayment) {
  const pis = [...byPayment.keys()];
  if (!pis.length) return 0;
  return (await query(`UPDATE gifts g SET deposit_ref = x.ref, deposited_on = x.day FROM unnest(?::text[], ?::text[], ?::text[]) AS x(pi, ref, day)
              WHERE g.org_id = ? AND g.stripe_payment_id = x.pi AND COALESCE(g.deposit_ref, '') = '' AND COALESCE(g.deposited_on, '') = '' AND g.import_id IS NULL RETURNING g.id`,
    [pis, pis.map(p => byPayment.get(p).ref), pis.map(p => byPayment.get(p).day), orgId])).length;
}
// FIX-314: the bank sent payout `ref` back, so its gifts reached no bank that day. Only what markPaidOut wrote: the payout's own name and its day.
const takeOffPayout = async (orgId, ref, day) => (await query("UPDATE gifts SET deposit_ref = NULL, deposited_on = NULL WHERE org_id = ? AND deposit_ref = ? AND deposited_on = ? AND stripe_payment_id IS NOT NULL AND import_id IS NULL RETURNING id", [orgId, ref, day])).length;
const stripeAccountOf = async orgId => { const [o] = await query("SELECT stripe_account_id FROM orgs WHERE id=?", [orgId]); return (o && o.stripe_account_id) || null; };

// FIX-325: of these gift ids, the ones whose money went back in full: marked refunded in full, or taken away by Stripe
// (the row is gone and the refund is on file). A gift that is merely missing is not one.
const givenBackInFull = async (q, orgId, ids) => (await q(`SELECT x.id FROM unnest(?::text[]) AS x(id)
  WHERE EXISTS (SELECT 1 FROM gifts g WHERE g.org_id=? AND g.id=x.id AND g.refunded_in_full IS TRUE)
     OR (NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id=? AND g.id=x.id)
         AND EXISTS (SELECT 1 FROM gift_refund_facts f WHERE f.org_id=? AND f.gift_id=x.id AND f.reversed_at IS NULL))`,
  [ids, orgId, orgId, orgId])).map(r => r.id);

module.exports = { givenBackInFull, noteStripeRefund, noteDisputeLost, disputeReversed, markPaidOut, takeOffPayout, stripeAccountOf };
