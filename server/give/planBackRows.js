// server/give/planBackRows.js · FIX-161. THE PLAN'S OWN ROW, when a plan Steward lost track of comes back.
//
// server/core/planBack.js decides whether it does and whose it is. It asks here to make the row, one for a Stripe subscription
// however often and in whatever order it is asked, and to find the plan a charge belongs to.
"use strict";
const { query } = require("../../db");
const { newId } = require("../shared/newId");
const { storedCentsOr0 } = require("../money/cents");

const bySubscription = async (orgId, subscriptionId) => (await query("SELECT * FROM recurring_subscriptions WHERE stripe_subscription_id = ? AND org_id = ?", [subscriptionId, orgId]))[0] || null;

// { made, plan }: `made` is false when the row was there already. What it was given to comes from the form's own words on the
// subscription, each only when it is this organization's.
async function make(orgId, { donorId, subscriptionId, sub, md, inv, interval, customerId, status = "active" }) {
  const mine = async (table, id) => (id && (await query(`SELECT id FROM ${table} WHERE id = ? AND org_id = ?`, [id, orgId])).length ? id : null);
  const paid = Number.isInteger(inv.amount_paid) ? inv.amount_paid : null, base = md.cover_fees === "true" ? storedCentsOr0(md.base_amount_cents) / 100 : 0;   // the form writes it in cents
  const [row] = await query(
    `INSERT INTO recurring_subscriptions (id, org_id, donor_id, stripe_subscription_id, stripe_customer_id, amount, interval, status,
        campaign_id, giving_page_id, fund_id, membership_level_id, cover_fee_amount, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE(to_timestamp(?), NOW())) ON CONFLICT (stripe_subscription_id) DO NOTHING RETURNING *`,
    [newId("rsub"), orgId, donorId, subscriptionId, customerId, paid == null ? null : paid / 100, interval || (md.frequency === "annual" ? "year" : "month"), status,
      await mine("campaigns", md.campaign_id), await mine("giving_pages", md.giving_page_id), await mine("fin_funds", md.fund_id), await mine("membership_levels", md.membership_level_id),
      paid != null && base > 0 && paid > base ? (paid - base) / 100 : 0, sub.start_date || sub.created || null]);
  const plan = row || await bySubscription(orgId, subscriptionId);
  return { made: !!row, plan: plan && { ...plan, dollars: plan.amount == null ? null : storedCentsOr0(plan.amount) / 100 } };
}

// The plan behind a charge: by the subscription Stripe named, else the customer's one running plan, the rule
// server/webhooks/stripe/gifts.js reads by. Two running plans are nobody's guess.
async function ofCharge(orgId, { subscriptionId = null, customerId = null }) {
  if (subscriptionId) return ((await bySubscription(orgId, subscriptionId)) || {}).id || null;
  const rows = customerId ? await query("SELECT id FROM recurring_subscriptions WHERE org_id = ? AND stripe_customer_id = ? AND status <> 'canceled'", [orgId, customerId]) : [];
  return rows.length === 1 ? rows[0].id : null;
}
const subscriptionOf = async (orgId, planId) => ((await query("SELECT stripe_subscription_id AS s FROM recurring_subscriptions WHERE id = ? AND org_id = ?", [planId, orgId]))[0] || {}).s || null;

require("../core/planBack").onRows({ make, ofCharge, subscriptionOf });
module.exports = { make, ofCharge, subscriptionOf };
