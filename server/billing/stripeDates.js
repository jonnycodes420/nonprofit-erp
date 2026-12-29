// server/billing/stripeDates.js · BILL-1. STRIPE'S DATES AND CARD, READ WHEREVER THIS API VERSION KEEPS THEM.
//
// Stripe moved `current_period_end` off the subscription and onto its items. Reading only the old place gave null,
// and the webhook wrote that null over the org's next charge date on every subscription.updated, the one that fires
// on the day of the first charge included. One reader, both places.
"use strict";
const iso = s => (s ? new Date(s * 1000).toISOString() : null);
const idOf = v => (v && typeof v === "object" ? v.id : v) || null;

function periodEndOf(sub) {
  if (!sub) return null;
  const item = sub.items && sub.items.data && sub.items.data[0];
  return iso(sub.current_period_end || (item && item.current_period_end));
}
// The period a paid invoice covers. A setup fee is a line whose period is a single instant, so the first line can't be
// trusted: the period is the line that ends last.
function invoicePeriod(inv) {
  const lines = ((inv && inv.lines && inv.lines.data) || []).map(l => l.period).filter(p => p && p.end);
  const p = lines.sort((a, b) => b.end - a.end)[0];
  return { start: iso(p && p.start), end: iso(p && p.end) };
}
// The subscription an invoice is for, or null for one that is for none. Newer API versions keep it under `parent`.
const invoiceSubscription = inv => idOf(inv && inv.subscription) || idOf(inv && inv.parent && inv.parent.subscription_details && inv.parent.subscription_details.subscription);
// The day she cancelled for, or null while it goes on.
const cancelDayOf = sub => iso(sub && sub.cancel_at) || (sub && sub.cancel_at_period_end ? periodEndOf(sub) : null);
// The card Stripe would charge: the subscription's own, else the customer's default. Null when there is none.
function cardOf(sub) {
  const cus = sub && typeof sub.customer === "object" ? sub.customer : null;
  const pm = (sub && typeof sub.default_payment_method === "object" && sub.default_payment_method)
    || (cus && cus.invoice_settings && typeof cus.invoice_settings.default_payment_method === "object" && cus.invoice_settings.default_payment_method) || null;
  return pm ? { last4: (pm.card && pm.card.last4) || null, brand: (pm.card && pm.card.brand) || pm.type || null } : null;
}
// A count of cents Stripe or Steward stored as a whole number (pg hands a BIGINT back as text). null stays null.
const wholeCents = v => (v == null || v === "" ? null : Math.round(+v));

module.exports = { wholeCents, iso, idOf, periodEndOf, invoicePeriod, invoiceSubscription, cancelDayOf, cardOf };
