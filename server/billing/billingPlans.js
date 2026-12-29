// billingPlans.js — maps a Stripe subscription to our plan value.
//
// Extracted as a pure module (like stripeKeys.js) so the price→plan logic is
// unit-testable without booting the Express app or hitting live Stripe.
//
// The subtle case this exists for: a Customer-Portal plan switch (Core ↔ Team)
// changes the subscription's PRICE but NOT its metadata.plan — that field was
// stamped once at checkout and goes stale. So the `customer.subscription.updated`
// webhook must read the plan off the live price, falling back to metadata only
// when the price isn't one we recognize (e.g. checkout, where metadata is set).

// Plan values a subscription may set. Core/Team are the live commercial model;
// seed/growth/impact are legacy (recognized for back-compat); founding is the
// private $99 founding-partner price (core tier). orgPlanTier() resolves any of
// these to core/team.
// GTM-1a adds the tier plans (`t1000_monthly` … `t10000_yearly`) and the
// internal $1 price. Read from the catalogue so a new band is recognised by
// the webhook the moment it exists — a plan value the webhook does not know
// is a subscription that silently stops updating the org's plan.
const PRICING = require("./pricing");
// PRICING-2: the bands on sale (shared/pricing.js BANDS) and every plan sold
// before them (EARLIER_PLANS), each with the env var that carries its price.
const TIER_PLAN_IDS = [];
for (const t of [...PRICING.TIERS, ...PRICING.LEGACY_TIERS]) TIER_PLAN_IDS.push(`${t.id}_monthly`, `${t.id}_yearly`);
const BILLING_PLAN_VALUES = new Set([
  ...PRICING.EARLIER_PLANS.map(p => p.plan),
  PRICING.INTERNAL_TEST.id, ...TIER_PLAN_IDS,
]);

// A Stripe Price id → our plan value (reverse of create-checkout's price map).
// Returns null when the price isn't one we recognize.
function planForPriceId(priceId, env = process.env) {
  if (!priceId) return null;
  const entries = PRICING.EARLIER_PLANS.map(p => [env[p.env], p.plan]);
  entries.push([env[PRICING.INTERNAL_TEST.env], PRICING.INTERNAL_TEST.id]);
  for (const t of [...PRICING.TIERS, ...PRICING.LEGACY_TIERS]) {   // PRICING-3: a held band renews on its own price
    entries.push([env[t.envMonthly], `${t.id}_monthly`]);
    entries.push([env[t.envYearly], `${t.id}_yearly`]);
  }
  const hit = entries.find(([pid]) => pid && pid === priceId);
  return hit ? hit[1] : null;
}
// The plan a subscription currently reflects: prefer the live price (survives a
// portal plan switch), fall back to metadata.plan (reliable at checkout time).
function planFromSubscription(sub, env = process.env) {
  const item = sub && sub.items && sub.items.data && sub.items.data[0];
  const priceId = (item && item.price && item.price.id) || (item && item.plan && item.plan.id) || null;
  const byPrice = planForPriceId(priceId, env);
  if (byPrice) return byPrice;
  return BILLING_PLAN_VALUES.has(sub && sub.metadata && sub.metadata.plan) ? sub.metadata.plan : null;
}

module.exports = { BILLING_PLAN_VALUES, planForPriceId, planFromSubscription };
