// server/give/planMove.js · FIX-93. A MONTHLY PLAN GOES TO THE LIVE PERSON ITS MONEY LANDS ON: the plan's own rows.
//
// server/core/onlinePerson.js decides who that is and owns their record. It asks here for the plan Steward holds, who holds
// it now, and to move it: the plan, the history of its changes and any change waiting on the donor go together, or not at
// all. `withPerson(client, plan)` is Core's write to the person, made in the same transaction.
"use strict";
const { query, withTransaction, queryTx, runTx } = require("../../db");
const { storedCentsOr0 } = require("../money/cents");

const of = async (orgId, subscriptionId) => (await query("SELECT id, donor_id, status FROM recurring_subscriptions WHERE stripe_subscription_id = ? AND org_id = ?", [subscriptionId, orgId]))[0] || null;
const holder = async (orgId, planId) => ((await query("SELECT donor_id FROM recurring_subscriptions WHERE id = ? AND org_id = ?", [planId, orgId]))[0] || {}).donor_id || null;
const statusOf = async (orgId, planId) => ((await query("SELECT status FROM recurring_subscriptions WHERE id = ? AND org_id = ?", [planId, orgId]))[0] || {}).status || null;
const move = (orgId, planId, fromId, toId, withPerson) => withTransaction(async c => {
  const [p] = await queryTx(c, `UPDATE recurring_subscriptions SET donor_id = ?, updated_at = NOW() WHERE id = ? AND org_id = ? AND donor_id = ?
                                 RETURNING id, amount, interval, status, stripe_subscription_id, stripe_customer_id`, [toId, planId, orgId, fromId]);
  if (!p) return null;
  await runTx(c, "UPDATE recurring_change_log SET donor_id = ? WHERE org_id = ? AND subscription_id = ?", [toId, orgId, planId]);
  await runTx(c, "UPDATE recurring_proposals SET donor_id = ? WHERE org_id = ? AND subscription_id = ? AND status = 'pending'", [toId, orgId, planId]);
  await withPerson(c, p);
  return { ...p, dollars: storedCentsOr0(p.amount) / 100 };
});

require("../core/onlinePerson").onPlan({ of, holder, statusOf, move });
module.exports = { of, holder, statusOf, move };
