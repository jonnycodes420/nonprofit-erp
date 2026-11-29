// server/admin/quotePrice.js · PRICING-2 item 5. A QUOTE ORG'S PRICE IN STRIPE.
//
// One product ("Steward · quoted"), and for each quote term one monthly and
// one annual recurring price at the amounts Jonathan set on /ops. Each price
// has a lookup_key carrying the term id and the amount, so making it twice
// finds the first. Prices only: nothing here creates a customer or a
// subscription, or charges anyone.
"use strict";
const PRODUCT_KEY = "steward_quote";

async function ensureProduct(stripe) {
  const found = await stripe.products.search({ query: `metadata['steward_key']:'${PRODUCT_KEY}'` }).catch(() => ({ data: [] }));
  if (found.data && found.data[0]) return found.data[0].id;
  const p = await stripe.products.create({ name: "Steward · quoted", metadata: { steward_key: PRODUCT_KEY } });
  return p.id;
}

async function ensurePrice(stripe, product, { key, cents, interval, termId }) {
  const hit = await stripe.prices.list({ lookup_keys: [key], limit: 1 });
  if (hit.data && hit.data[0]) return hit.data[0].id;
  const p = await stripe.prices.create({ product, currency: "usd", unit_amount: cents, lookup_key: key,
    recurring: { interval }, metadata: { steward_term: termId } });
  return p.id;
}

async function ensureQuotePrices(stripe, term) {
  const product = await ensureProduct(stripe);
  const monthly = await ensurePrice(stripe, product, { key: `${PRODUCT_KEY}_${term.id}_m${term.monthly_cents}`, cents: term.monthly_cents, interval: "month", termId: term.id });
  const annual = await ensurePrice(stripe, product, { key: `${PRODUCT_KEY}_${term.id}_y${term.annual_cents}`, cents: term.annual_cents, interval: "year", termId: term.id });
  return { monthly, annual };
}

module.exports = { ensureQuotePrices };
