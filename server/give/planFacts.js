// server/give/planFacts.js · CONNECT-5. WHAT MONEY SAYS ABOUT A RECURRING PLAN, HANDED TO THE PRODUCTS THAT ASK
// (server/boot/steps-4.js). Reads only.
"use strict";
// Does this Stripe customer pay for a membership? That payment gives the person their membership, so the donation webhook
// never holds it for "Same gift?" (server/connections/stripeSameGift.js).
const paysForMembership = async (query, orgId, customerId) => !!customerId && (await query(
  "SELECT 1 AS x FROM recurring_subscriptions WHERE org_id=? AND stripe_customer_id=? AND membership_level_id IS NOT NULL AND status <> 'canceled' LIMIT 1", [orgId, customerId])).length > 0;

module.exports = { paysForMembership };
