// server/give/planFailure.js · FIX-86 item 6. THE PLAN A FAILED CARD BELONGS TO, for server/core/cardFailed.js.
"use strict";
const { query } = require("../../db");
const { FAILURE_KEY } = require("../../shared/numbers/recurringPlans");

require("../core/cardFailed").onPlan(async ({ orgId, stripeSubscriptionId = null, planId = null }) => {
  const [p] = await query(
    `SELECT ${FAILURE_KEY("rs")} AS key, rs.donor_id, rs.amount, rs.interval, rs.status IN ('past_due','recovering') AS failing
       FROM recurring_subscriptions rs WHERE rs.org_id = ? AND (rs.id = ?::text OR rs.stripe_subscription_id = ?::text) AND rs.first_failed_at IS NOT NULL`, [orgId, planId, stripeSubscriptionId]);
  return p ? { key: p.key, donorId: p.donor_id, amount: p.amount, interval: p.interval, failing: p.failing } : null;
});
