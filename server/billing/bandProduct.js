// server/billing/bandProduct.js · ORDER-3 item 2. A BAND'S STRIPE PRODUCT, BY ITS OWN NAME.
//
// An order's card step puts the typed price inline on the band's own Stripe product
// (price_data.product). It used to find that product by reading
// STRIPE_PRICE_<BAND>_MONTHLY and taking the monthly price's product, so a yearly order
// crashed on prod when the monthly variable was missing (30 Nov, SW-2026-0003: "No Stripe
// price is configured for r2500 (STRIPE_PRICE_R2500_MONTHLY)").
//
// Now the product is found by what it is, never through another price's variable:
//   1. STRIPE_PRODUCT_<BAND>, when it is set (shared/pricing.js envProduct);
//   2. the band's own lookup keys, steward_<band>_monthly / _yearly / _setup, which
//      scripts/ops/stripe-live-prices.js puts on every price it makes;
//   3. the product whose metadata says steward_band=<band> (the same script sets it).
// The answer is kept per Stripe mode and band for the life of the process.
//
// THE PLANTED DEFECT (ORDER3_PLANT=monthlyproduct, TEST_MODE=1): the product is read off the
// monthly price's variable again, as before ORDER-3 (tests/order3-billing-ready.test.js §2).
"use strict";
const P = require("../../shared/pricing.js");

const cache = new Map();
const plant = () => (process.env.TEST_MODE === "1" ? process.env.ORDER3_PLANT || "" : "");
const lookupKeys = bandId => ["monthly", "yearly", "setup"].map(k => `steward_${bandId}_${k}`);
const productIdOf = p => (p && (typeof p.product === "string" ? p.product : p.product && p.product.id)) || null;

// { id, via } or throws an Error whose message names what is missing, in one sentence.
async function productFor(stripe, bandId, { env = process.env, mode = "?" } = {}) {
  const band = P.bandById(bandId);
  if (!band) throw Object.assign(new Error(`There is no band called ${bandId}.`), { code: "no_band" });
  if (plant() === "monthlyproduct") {   // the defect: the monthly variable again
    const id = env[band.envMonthly];
    if (!id) throw Object.assign(new Error(`No Stripe price is configured for ${band.id} (${band.envMonthly}).`), { code: "no_product" });
    return { id: productIdOf(await stripe.prices.retrieve(id)), via: band.envMonthly };
  }
  if (band.envProduct && env[band.envProduct]) return { id: env[band.envProduct], via: band.envProduct };
  const key = `${mode}:${band.id}`;
  if (cache.has(key)) return cache.get(key);
  let found = null;
  const listed = await stripe.prices.list({ lookup_keys: lookupKeys(band.id), limit: 3 }).catch(e => { if (isAuth(e)) throw e; return null; });
  const byKey = listed && (listed.data || []).map(productIdOf).find(Boolean);
  if (byKey) found = { id: byKey, via: `lookup key steward_${band.id}_*` };
  if (!found && stripe.products && typeof stripe.products.search === "function") {
    const hit = await stripe.products.search({ query: `metadata['steward_band']:'${band.id}' AND active:'true'`, limit: 1 }).catch(e => { if (isAuth(e)) throw e; return null; });
    const p = hit && (hit.data || [])[0];
    if (p && p.id) found = { id: p.id, via: `product metadata steward_band=${band.id}` };
  }
  if (!found) throw Object.assign(new Error(`Steward can't find the Stripe product for ${band.label}: set ${band.envProduct}, or give its prices the lookup keys steward_${band.id}_monthly, _yearly and _setup.`), { code: "no_product" });
  cache.set(key, found);
  return found;
}

function isAuth(e) {
  const t = e && (e.type || (e.raw && e.raw.type));
  const st = e && (e.statusCode || (e.raw && e.raw.statusCode));
  return t === "StripeAuthenticationError" || t === "authentication_error" || t === "StripePermissionError" || st === 401 || st === 403;
}

const forget = () => cache.clear();

module.exports = { productFor, lookupKeys, isAuth, forget };
