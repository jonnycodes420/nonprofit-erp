// shared/numbers/priceDeductible.js · DONOR-2. WHAT A PRICE STATES AS DEDUCTIBLE.
//
// Before any gift exists, an event page states each ticket's deductible part
// and a membership page each level's. It is the gift rule (deductible.js): the
// price less the fair market value of what comes with it, never below $0 and
// never above the price, so the page, the check before Publish and the receipt
// state one number. Integer cents in and out. No requires: the page editor in
// the browser reads this file as well as the server.
"use strict";

// A value already in cents (a number, or its digits as text), to a whole cent;
// anything else is 0. It never clamps, so a page that states a negative or a
// too-large part is seen as it is.
const wholeCents = v => {
  const n = typeof v === "string" ? (v.trim() === "" ? NaN : Number(v)) : v;
  return typeof n === "number" && Number.isFinite(n) ? Math.round(n) : 0;
};

function priceDeductibleCents(priceCents, fmvCents) {
  const p = Math.max(0, wholeCents(priceCents)), f = Math.max(0, wholeCents(fmvCents));
  return Math.min(p, Math.max(0, p - f));
}

module.exports = { priceDeductibleCents, wholeCents };
