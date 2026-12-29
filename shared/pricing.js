// shared/pricing.js · PRICING-2. ONE PRICE, COMPUTED ONCE.
//
// Every dollar amount for a Steward plan is in this file and nowhere else
// (Jonathan, 29 Nov 2026). Billing, the close link, the webhook's price map,
// /ops, the Stripe price script and the census all read it. The arch-check
// `plan-prices` rule fails CI on a plan's dollar amount written anywhere else.
//
// The public website shows no price (ONBOARD-4): its one action is booking a
// call. The site's build fails on any figure from this file
// (client/scripts/no-public-prices.mjs).
//
// Both sides read this file: the browser imports it (ESM, shared/ is
// "type": "module"), the server requires it (Node 22 loads ESM through
// require). Import only the names you need, so the browser bundle holds no
// more of it than the screen shows.
//
// WHAT A RECORD IS lives in shared/numbers/records.js with its count, not
// here: a price is set by the count, it does not define it.

// ── THE BANDS ──────────────────────────────────────────────────────────────
// `maxRecords` is inclusive: exactly 500 records is the first band, 501 the
// second. Each band has a monthly price and a one-time setup fee. An annual
// plan is ANNUAL_MONTHS times the monthly price, billed once a year (ten
// months for twelve), so the annual figure is computed, never written down.
// Each band names the env vars that carry its three Stripe price ids; the ids
// themselves are Jonathan's to create (scripts/ops/stripe-live-prices.js).
// ORDER-3: `envProduct` may carry the band's Stripe product id. It is optional:
// without it the product is found by the band's own lookup keys
// (steward_<band>_monthly …) or its metadata (server/billing/bandProduct.js),
// so a yearly or custom-priced order never reads a monthly price variable.
export const BANDS = Object.freeze([
  Object.freeze({ id: "b500", maxRecords: 500, monthlyUsd: 149, setupUsd: 75, label: "Up to 500 records",
    envMonthly: "STRIPE_PRICE_B500_MONTHLY", envYearly: "STRIPE_PRICE_B500_YEARLY", envSetup: "STRIPE_PRICE_B500_SETUP",
    envProduct: "STRIPE_PRODUCT_B500" }),
  Object.freeze({ id: "b1000", maxRecords: 1000, monthlyUsd: 249, setupUsd: 250, label: "501 to 1,000 records",
    envMonthly: "STRIPE_PRICE_B1000_MONTHLY", envYearly: "STRIPE_PRICE_B1000_YEARLY", envSetup: "STRIPE_PRICE_B1000_SETUP",
    envProduct: "STRIPE_PRODUCT_B1000" }),
  Object.freeze({ id: "b2500", maxRecords: 2500, monthlyUsd: 399, setupUsd: 500, label: "1,001 to 2,500 records",
    envMonthly: "STRIPE_PRICE_B2500_MONTHLY", envYearly: "STRIPE_PRICE_B2500_YEARLY", envSetup: "STRIPE_PRICE_B2500_SETUP",
    envProduct: "STRIPE_PRODUCT_B2500" }),
  Object.freeze({ id: "r10000", maxRecords: 10000, monthlyUsd: 529, setupUsd: 750, label: "2,501 to 10,000 records",
    envMonthly: "STRIPE_PRICE_R10000_MONTHLY", envYearly: "STRIPE_PRICE_R10000_YEARLY", envSetup: "STRIPE_PRICE_R10000_SETUP",
    envProduct: "STRIPE_PRODUCT_R10000" }),
]);

// ── HELD BANDS (PRICING-3) ─────────────────────────────────────────────────
// The two bands sold until PRICING-3 (30 Dec 2026). Nobody new is sold one. An
// org already on one keeps its price: the webhook knows its Stripe price by
// the same variables as before, it is never measured against the bands above
// and never moved, up or down. They have ids of their own, and the bands above
// have new ones, because "r500 costs $249" and "up to 500 costs $149" are both
// true at once. An order or a close link written on one still opens and pays.
export const HELD_BANDS = Object.freeze([
  Object.freeze({ id: "r500", minRecords: 0, maxRecords: 500, monthlyUsd: 249, setupUsd: 250, label: "Up to 500 records",
    envMonthly: "STRIPE_PRICE_R500_MONTHLY", envYearly: "STRIPE_PRICE_R500_YEARLY", envSetup: "STRIPE_PRICE_R500_SETUP",
    envProduct: "STRIPE_PRODUCT_R500" }),
  Object.freeze({ id: "r2500", minRecords: 501, maxRecords: 2500, monthlyUsd: 399, setupUsd: 500, label: "501 to 2,500 records",
    envMonthly: "STRIPE_PRICE_R2500_MONTHLY", envYearly: "STRIPE_PRICE_R2500_YEARLY", envSetup: "STRIPE_PRICE_R2500_SETUP",
    envProduct: "STRIPE_PRODUCT_R2500" }),
]);

// Ten months for twelve.
export const ANNUAL_MONTHS = 10;
export const annualUsd = monthlyUsd => monthlyUsd * ANNUAL_MONTHS;
// HONEST-10 item 2: the yearly price in words, wherever a yearly price is shown beside a monthly one.
export const ANNUAL_WORDS = `${['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'][ANNUAL_MONTHS] || ANNUAL_MONTHS} months' price for twelve months`;

// Above the top band there is no computed price: Jonathan quotes it and sets
// it on /ops. A real state with a name, never a missing band.
export const QUOTE = Object.freeze({
  id: "quote",
  minRecords: BANDS[BANDS.length - 1].maxRecords + 1,
  label: "Over 10,000 records",
  line: "Your plan is set with Steward.",
});

// HONEST-7 item 2 (fleet: Billing's band and the next band read as two different scales): a band said as one rung of
// one ladder, "Up to 10,000 records: $529 a month". Above the top band, the quote.
export function ladderWords(band) {
  if (!band) return null;
  if (band.id === QUOTE.id) return `${QUOTE.label}: the price is set with Steward`;
  return `Up to ${band.maxRecords.toLocaleString("en-US")} records: $${band.monthlyUsd.toLocaleString("en-US")} a month`;
}

// HONEST-8 item 2: the band an order was written for, in words with both cadences, so Billing can set it beside the
// org's own band: "501 to 2,500 records: $399 a month, $3,990 a year".
export function bandWords(band) {
  if (!band) return null;
  if (band.id === QUOTE.id) return `${QUOTE.label}: the price is set with Steward`;
  const usd = n => "$" + n.toLocaleString("en-US");
  // HONEST-10 item 2 (fleet: "'$249 a month, $2,490 a year', which is arithmetically inconsistent ($249 x 12 =
  // $2,988)"). It is the agreement: a year costs ten months' price for twelve. The sentence says so, with the month
  // that works out to, so the order's body ("$207.50 a month") and its summary read as one price.
  const yearCents = annualUsd(band.monthlyUsd) * 100;
  const perMonth = Math.round(yearCents / 12);
  const cents = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return `${band.label}: ${usd(band.monthlyUsd)} a month, or ${usd(annualUsd(band.monthlyUsd))} a year (${ANNUAL_WORDS}, about ${cents(perMonth)} a month)`;
}

// The two cadences, by the word a person reads and the word in a plan value
// (`b2500_yearly`). "yearly" stays the plan-value word, so every existing
// subscription's metadata still reads.
export const INTERVALS = Object.freeze({ monthly: "Monthly", yearly: "Annual" });

// ── THE INTERNAL TEST PRICE ────────────────────────────────────────────────
// One dollar, never offered. Only a super-admin control moves an org onto it.
// The browser never imports this name, so it is not in any bundle
// (tests/gtm1a-internal-price.test.js).
export const INTERNAL_TEST = Object.freeze({
  id: "internal_test", name: "Internal test", monthlyUsd: 1,
  env: "STRIPE_PRICE_INTERNAL_TEST", publiclyOfferable: false,
});

// ── EARLIER PLANS ──────────────────────────────────────────────────────────
// The plans Steward sold before PRICING-2: their plan values and the env vars
// that carry their Stripe prices, so the webhook still recognises a renewal.
// No name and no amount: an org on one pays what its Stripe subscription
// bills (orgs.billing_mrr_cents) until Jonathan sets its terms on /ops.
export const EARLIER_PLANS = Object.freeze([
  ["core", "STRIPE_PRICE_CORE"], ["team", "STRIPE_PRICE_TEAM"], ["founding", "STRIPE_PRICE_FOUNDING"],
  ["seed", "STRIPE_PRICE_SEED"], ["growth", "STRIPE_PRICE_GROWTH"], ["impact", "STRIPE_PRICE_IMPACT"],
  ["t1000_monthly", "STRIPE_PRICE_T1000_MONTHLY"], ["t1000_yearly", "STRIPE_PRICE_T1000_YEARLY"],
  ["t5000_monthly", "STRIPE_PRICE_T5000_MONTHLY"], ["t5000_yearly", "STRIPE_PRICE_T5000_YEARLY"],
  ["t10000_monthly", "STRIPE_PRICE_T10000_MONTHLY"], ["t10000_yearly", "STRIPE_PRICE_T10000_YEARLY"],
  ["r25000_monthly", "STRIPE_PRICE_R25000_MONTHLY"], ["r25000_yearly", "STRIPE_PRICE_R25000_YEARLY"],
].map(([plan, env]) => Object.freeze({ plan, env })));
export const EARLIER_PLAN_NAME = "Earlier plan";

// $50 a month off, for ever, on whichever band a founding org is on: a Stripe
// coupon rather than a price, so it survives a band change. Server only.
export const FOUNDING_COUPON = Object.freeze({ couponId: "Gv9E1KkK", promotionCode: "STEWARD50", offUsdPerMonth: 50 });

// ── LOOKUPS ────────────────────────────────────────────────────────────────

// By id, the bands on sale and the held ones: an order or a plan may name either.
export const bandById = id => BANDS.find(b => b.id === id) || HELD_BANDS.find(b => b.id === id) || null;
export const isHeldBand = id => HELD_BANDS.some(b => b.id === id);

// The band a record count falls in, or QUOTE above the top band. Null only
// for a count that is not a count.
export function bandForRecords(n) {
  const count = Number(n);
  if (!Number.isFinite(count) || count < 0) return null;
  return BANDS.find(b => count <= b.maxRecords) || QUOTE;
}

// A plan value (`b2500_yearly`) → { band, interval }, or null for any plan
// that is not on a band on sale (a held band, an earlier plan, the trial,
// internal). The band check and the renewal move read this one, so an org on
// a held band is never measured and never moved.
const planParts = plan => {
  const m = /^([a-z0-9]+)_(monthly|yearly)$/.exec(String(plan || ""));
  const band = m && bandById(m[1]);
  return band ? { band, interval: m[2] } : null;
};
export function bandOfPlan(plan) {
  const on = planParts(plan);
  return on && !isHeldBand(on.band.id) ? on : null;
}
// The same for a held band's plan (`r500_monthly`), null for any other.
export function heldBandOfPlan(plan) {
  const on = planParts(plan);
  return on && isHeldBand(on.band.id) ? on : null;
}

export const isEarlierPlan = plan => EARLIER_PLANS.some(p => p.plan === String(plan || ""));

// The one answer to "what is this plan called?", for every screen: a band
// plan is named by its band, every plan sold before PRICING-2 is "Earlier
// plan" (no old tier name reaches a screen). Null for a value nothing
// recognises, so a caller shows the raw value rather than a wrong name.
export function planDisplayName(plan) {
  const s = String(plan || "").trim();
  if (!s) return null;
  if (s === INTERNAL_TEST.id) return INTERNAL_TEST.name;
  const on = planParts(s) || (bandById(s) ? { band: bandById(s) } : null);
  if (on) return on.band.label;
  if (isEarlierPlan(s)) return EARLIER_PLAN_NAME;
  if (s === "trial") return "Trial";
  if (s === "portal") return "Donor Portal";
  return null;
}

// The cadence under the name: "Monthly" or "Annual".
export function planDisplayBand(plan) {
  const on = planParts(plan);
  return on ? INTERVALS[on.interval] : null;
}

// What one band costs, in whole dollars, for one cadence.
export function bandPrice(band, interval = "monthly") {
  if (!band || band === QUOTE || band.id === QUOTE.id) return null;
  return { monthlyUsd: band.monthlyUsd, annualUsd: annualUsd(band.monthlyUsd), setupUsd: band.setupUsd,
    chargeUsd: interval === "yearly" ? annualUsd(band.monthlyUsd) : band.monthlyUsd, interval };
}

// The env var that carries a band's Stripe price for "monthly", "yearly" or
// "setup".
export function priceEnvFor(bandId, interval) {
  const b = bandById(bandId);
  if (!b) return null;
  return interval === "yearly" ? b.envYearly : interval === "monthly" ? b.envMonthly : interval === "setup" ? b.envSetup : null;
}

// ── THE ONE PRICE ──────────────────────────────────────────────────────────
// What an org pays, and why. Every screen and the Stripe check read this.
//   org:     { plan, billing_mrr_cents, custom_price_cents }
//   records: the count from shared/numbers/records.js
//   terms:   the org's open terms from /ops (server/admin/priceTerms.js):
//            [{ kind: "rate"|"setup_waived"|"free_until"|"quote", monthly_cents,
//               annual_cents, until_on, reason }]
//   today:   "YYYY-MM-DD", the org's civil today (a free_until ends on its day)
//   order:   ORDER-2: the org's signed order, its figures already made by
//            shared/numbers/orderFigures.js (server/admin/priceTerms.js reads
//            it): { interval: "monthly"|"yearly", monthlyCents, yearlyCents,
//            words, number, setupCents }. What she signed is what she is told she pays.
// Returns { source, band, interval, monthlyUsd, annualUsd, chargeUsd, setupUsd,
//           setupWaived, freeUntil, quote, nextBand, toNextBand, sentence }.
//
// Order: free_until beats everything while it runs; a negotiated rate beats
// the band; a signed order (ORDER-2) beats a price agreed before PRICING-2 and
// the band, and carries its own interval (a yearly order's year is exact); a quote org has no computed price, only what Jonathan set; an
// earlier plan pays what Stripe bills; otherwise the band of its records.
export function priceFor({ org = {}, records = 0, terms = [], today = null, order = null } = {}) {
  const fits = bandForRecords(records);
  const onPlan = bandOfPlan(org.plan), held = heldBandOfPlan(org.plan);
  const interval = (onPlan && onPlan.interval) || (/_yearly$/.test(String(org.plan || "")) ? "yearly" : "monthly");
  const open = (terms || []).filter(t => t && !t.ended_at);
  const term = kind => open.find(t => t.kind === kind) || null;
  const free = term("free_until");
  const rate = term("rate");
  const quote = term("quote");
  const setupWaived = !!term("setup_waived");
  const band = fits === QUOTE ? null : fits;
  const next = band ? BANDS[BANDS.indexOf(band) + 1] || QUOTE : null;
  const base = {
    band: band ? band.id : (fits ? QUOTE.id : null), bandLabel: fits ? fits.label : null, interval,
    setupUsd: setupWaived ? 0 : (band ? band.setupUsd : null), setupWaived,
    nextBand: next ? next.id : null, nextBandLabel: next ? next.label : null,
    toNextBand: band ? Math.max(0, band.maxRecords + 1 - Number(records || 0)) : null,
    freeUntil: null, quote: fits === QUOTE,
  };
  const set = (source, monthlyCents, annualCents) => {
    const m = monthlyCents == null ? null : monthlyCents / 100;
    const a = annualCents != null ? annualCents / 100 : (m == null ? null : annualUsd(m));
    return { ...base, source, monthlyUsd: m, annualUsd: a, chargeUsd: interval === "yearly" ? a : m };
  };
  if (free && (!today || !free.until_on || String(free.until_on).slice(0, 10) >= today))
    return { ...set("free_until", 0, 0), freeUntil: free.until_on ? String(free.until_on).slice(0, 10) : null };
  if (rate) return set("rate", rate.monthly_cents, rate.annual_cents);
  if (order && Number(order.monthlyCents) > 0) {
    const yearly = order.interval === "yearly";
    // Its setup fee is the order's too (Waived when it has none), never the band's.
    const setupCents = Math.max(0, Math.round(Number(order.setupCents) || 0));
    // ORDER-3: her plan is the order's, so no band move is suggested: the record count changes nothing she signed.
    return { ...base, source: "order", interval: yearly ? "yearly" : "monthly", setupUsd: setupCents / 100, setupWaived: setupCents === 0, monthlyUsd: order.monthlyCents / 100,
      annualUsd: order.yearlyCents / 100, chargeUsd: (yearly ? order.yearlyCents : order.monthlyCents) / 100,
      priceWords: order.words || null, orderNumber: order.number || null, planName: order.planName || null,
      nextBand: null, nextBandLabel: null, toNextBand: null };
  }
  // A price agreed before PRICING-2 (the super-admin custom price, a signed
  // quote): a negotiated rate that has no reason row yet.
  if (org.custom_price_cents != null) return set("rate", Number(org.custom_price_cents), null);
  if (quote && fits === QUOTE) return set("quote", quote.monthly_cents, quote.annual_cents);
  // PRICING-3: a held band keeps the price it was sold at, whatever the record count, with no next band.
  if (held) return { ...set("band", held.band.monthlyUsd * 100, annualUsd(held.band.monthlyUsd) * 100), held: true, quote: false,
    band: held.band.id, bandLabel: held.band.label, setupUsd: setupWaived ? 0 : held.band.setupUsd, nextBand: null, nextBandLabel: null, toNextBand: null };
  if (fits === QUOTE) return quote ? set("quote", quote.monthly_cents, quote.annual_cents) : set("quote", null, null);
  if (isEarlierPlan(org.plan)) {
    const c = org.billing_mrr_cents == null ? null : Number(org.billing_mrr_cents);
    return set("earlier", c, c == null ? null : c * 12);   // billing_mrr_cents is the monthly figure
  }
  if (!band) return set("none", null, null);
  return set("band", band.monthlyUsd * 100, annualUsd(band.monthlyUsd) * 100);
}

// ── ORDER-3 · THE PLAN LINE ────────────────────────────────────────────────
// What Billing's "Current Plan" and its "Band" say, from the one price above,
// so the two lines can never name two different bands (the fleet's 30 Nov
// repro: "Current Plan" said 501 to 2,500 records while "Band" said Up to 500
// records and suggested a move).
//   On a signed order: the plan is the order's (its name, its cadence) and there is
//     no band line and no band move: the price is what she signed.
//   On a quote (over 10,000 records): the plan is the quote; no band move.
//   On a band price: the plan line IS the band line, the band her records put her in,
//     the band priceFor charged for.
//   Anything else (the trial, an earlier plan, a rate, free until): the plan's own name,
//     and the band her records fall in.
// Returns { name, cadence, band, source }: `band` null means "show no band line".
export function planLine({ plan = null, price = null } = {}) {
  const p = price || {};
  if (p.source === "order") return { name: p.planName || planDisplayName(plan) || "Your signed order", cadence: INTERVALS[p.interval] || null, band: null, source: "order" };
  if (p.source === "quote") return { name: QUOTE.label, cadence: INTERVALS[p.interval] || null, band: null, source: "quote" };
  if (p.source === "band" && (bandOfPlan(plan) || heldBandOfPlan(plan)) && p.bandLabel) return { name: p.bandLabel, cadence: INTERVALS[p.interval] || null, band: p.bandLabel, source: "band" };
  // source "plan": the name is the plan's own (the trial, an earlier plan), so it is not compared with the band.
  return { name: planDisplayName(plan), cadence: planDisplayBand(plan), band: p.bandLabel || null, source: "plan" };
}
