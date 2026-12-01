// tests/lib/order3Checks.js · ORDER-3 item 5. BILLING SAYS ONE BAND.
//
// The fleet, 30 Nov: "'Current Plan' says 501 to 2,500 records (and so does Checkout's product
// name). Two lines further down, 'Band' says Up to 500 records and suggests '435 more records
// would put you in 501 to 2,500 records, at $399 a month'."
//
// For an org on a signed order, the key is what she signed (order_signatures, written once, by
// her click): the plan's name, its price in cents and its cadence. Billing (GET /billing/status),
// /ops → Pricing (GET /ops/pricing, when the caller hands a super-admin's `opsGet`) and the order
// must say the same, and Billing suggests no band move. For an org on a band price, Billing's
// plan line and band line must be one band (shared/pricing.js planLine), the band its price is for.
"use strict";

async function order3Checks({ orgId, get, q, agree, diffs, skip, opsGet = null }) {
  if (skip.has("billingPlan")) return;
  const b = await get("/billing/status");
  if (!b || !b.planLine) { diffs.push("billing plan: GET /billing/status has no planLine (ORDER-3)"); return; }
  const [sig] = await q(`SELECT g.snapshot, l.order_json FROM order_signatures g JOIN start_links l ON l.id = g.start_link_id
                          WHERE g.org_id = $1 AND l.status IN ('signed','completed') AND COALESCE(l.order_json->>'subscribed','false') <> 'true'
                          ORDER BY g.signed_at DESC LIMIT 1`, [orgId]);
  const ops = opsGet ? ((await opsGet("/ops/pricing")) || {}).rows || [] : [];
  const opsRow = ops.find(r => r.id === orgId) || null;
  const usdCents = v => (v == null ? undefined : Math.round(Number(v) * 100));
  if (sig) {
    const s = sig.snapshot || {};
    const key = { name: sig.order_json.planName, cents: Number(s.figures && s.figures.priceCents), interval: sig.order_json.interval === "year" ? "yearly" : "monthly" };
    agree("billing plan: the plan's name (ORDER-3)", [["the signed order", key.name], ["Billing's Current Plan", b.planLine.name],
      ["/ops → Pricing", opsRow ? opsRow.planName : undefined]]);
    agree("billing plan: the price, in cents (ORDER-3)", [["the signed order", key.cents], ["Billing's price", usdCents(b.priceUsd)],
      ["/ops → Pricing", opsRow && opsRow.price ? usdCents(opsRow.price.chargeUsd) : undefined]]);
    agree("billing plan: the cadence (ORDER-3)", [["the signed order", key.interval], ["Billing", b.interval], ["/ops → Pricing", opsRow && opsRow.price ? opsRow.price.interval : undefined]]);
    if (b.planLine.band) diffs.push(`billing plan (ORDER-3): she is on signed order ${b.orderNumber || ""}, and Billing still shows a Band line, "${b.planLine.band}"`);
    if (b.nextBand) diffs.push(`billing plan (ORDER-3): she is on a signed order, and Billing suggests a band move: "${b.nextBand.sentence}"`);
    return;
  }
  if (b.planLine.source === "band") {
    agree("billing plan: Current Plan and Band are one band (ORDER-3)", [["the price's band", b.band && b.band.label], ["Current Plan", b.planLine.name], ["Band", b.planLine.band]]);
  }
}

module.exports = { order3Checks };
