// server/core/giftThatPays.js · FIX-231. THE GIFT THAT PAID FOR SOMETHING ANOTHER PRODUCT SOLD, for a product that may not name
// Core's tables. The caller keeps which gift paid; this says whether it is here, which gifts could be the payment, and puts
// what it bought on it. The amount of a gift never moves here.
"use strict";
const { query, run } = require("../db/query");
const { GIFT } = require("../../shared/numbers/money");
const { TAKEN_BACK } = require("../../shared/numbers/refundFacts");
const { PAID_AN_INSTALLMENT } = require("./incomeKinds");

// SQL, each about a gift id and an org id held by the caller's row.
const HERE = (org, gift) => `EXISTS (SELECT 1 FROM gifts pg WHERE pg.id = ${gift} AND pg.org_id = ${org})`;
const HERE_BY_ANOTHER_WAY = (org, gift, payment) => `EXISTS (SELECT 1 FROM gifts pg WHERE pg.id = ${gift} AND pg.org_id = ${org} AND pg.stripe_payment_id IS DISTINCT FROM ${payment})`;

// Money these people gave that hasn't paid for anything: not a refund, a credit, a pledge payment or part of a gift that has a
// refund, and nothing taken off it for something they received. `used(giftId)`: SQL for what the caller says is taken.
const unspent = (orgId, donorIds, used) => query(`SELECT g.id, g.donor_id, g.amount, LEFT(g.date, 10) AS date, g.payment_method AS method FROM gifts g
    WHERE g.org_id = ? AND g.donor_id = ANY(?::text[]) AND ${GIFT("g")} AND g.refund_of IS NULL AND g.pledge_id IS NULL AND COALESCE(g.type, '') NOT IN ('in_kind', 'in-kind')
      AND COALESCE(g.quid_pro_quo_value, 0) = 0 AND COALESCE(g.deductible_amount, g.amount) = g.amount
      AND NOT EXISTS (SELECT 1 FROM gifts r WHERE r.org_id = g.org_id AND r.refund_of = g.id)
      AND NOT ${PAID_AN_INSTALLMENT("g")} AND NOT ${used("g.org_id", "g.id")}
    ORDER BY g.date, g.id`, [orgId, donorIds]);

// A gift saved for one winning bid says so in its key, whatever became of the item since. `after`: the gift it stands in for.
const FOR_A_BID = "auction-paid:";
const bidKey = (bidId, after) => `${FOR_A_BID}${bidId}${after ? `:${after}` : ""}`;
const recordedForABid = g => String(g.idempotency_key || "").startsWith(FOR_A_BID);
// Those saved for these bids, or paid by these card payments, that `used` doesn't name and that weren't refunded.
const recordedForBids = (orgId, bidIds, paymentIds, used) => query(`SELECT g.id, g.stripe_payment_id, g.amount, LEFT(g.date, 10) AS date, g.payment_method AS method,
      CASE WHEN STARTS_WITH(g.idempotency_key, '${FOR_A_BID}') THEN SPLIT_PART(g.idempotency_key, ':', 2) END AS bid_id FROM gifts g
    WHERE g.org_id = ? AND (STARTS_WITH(g.idempotency_key, '${FOR_A_BID}') AND SPLIT_PART(g.idempotency_key, ':', 2) = ANY(?::text[]) OR g.stripe_payment_id = ANY(?::text[]))
      AND ${GIFT("g")} AND g.refund_of IS NULL AND NOT EXISTS (SELECT 1 FROM gifts r WHERE r.org_id = g.org_id AND r.refund_of = g.id) AND NOT ${used("g.org_id", "g.id")}
    ORDER BY g.date, g.id`, [orgId, bidIds, paymentIds]);

// The gift, held until the caller's transaction ends.
const hold = async (orgId, giftId) => (await query("SELECT * FROM gifts WHERE id = ? AND org_id = ? FOR UPDATE", [giftId, orgId]))[0] || null;
// What it bought, on a gift that doesn't say so already.
const saysWhatItBought = (orgId, giftId, { value, desc }) => run(
  `UPDATE gifts SET quid_pro_quo_value = ?, quid_pro_quo_desc = ?, deductible_amount = GREATEST(0, amount - ?) WHERE id = ? AND org_id = ? AND COALESCE(quid_pro_quo_value, 0) = 0`,
  [value, desc, value, giftId, orgId]);
// The Undo of that.
const boughtNothing = (orgId, giftId, { dropEvent }) => run(
  `UPDATE gifts SET quid_pro_quo_value = NULL, quid_pro_quo_desc = NULL, deductible_amount = NULL, event_id = CASE WHEN ? THEN NULL ELSE event_id END WHERE id = ? AND org_id = ?`, [dropEvent, giftId, orgId]);
// The event it was for, when it names none.
const atEvent = (orgId, giftId, eventId) => run("UPDATE gifts SET event_id = ? WHERE id = ? AND org_id = ? AND event_id IS NULL", [eventId, giftId, orgId]);
// What is deductible on these gifts now, for those that say.
const stillDeductible = (orgId, giftIds) => query("SELECT id, amount, deductible_amount FROM gifts WHERE org_id = ? AND id = ANY(?::text[]) AND deductible_amount IS NOT NULL", [orgId, giftIds]);
// Its line on the timeline.
const lineOf = async (orgId, giftId) => ((await query("SELECT id FROM interactions WHERE org_id = ? AND gift_id = ? ORDER BY created_at, id LIMIT 1", [orgId, giftId]))[0] || {}).id || null;

module.exports = { HERE, HERE_BY_ANOTHER_WAY, TAKEN_BACK, unspent, bidKey, recordedForABid, recordedForBids, hold, saysWhatItBought, boughtNothing, atEvent, stillDeductible, lineOf };
