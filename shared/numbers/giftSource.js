// shared/numbers/giftSource.js · MONEY-2 item 8. THE WORD FOR WHERE A GIFT CAME FROM, ONE RULE.
//
// Fleet (7 to 8 Dec): "Next step also labels Cash gifts as Stripe." The profile's thank step named the person
// who OPENED the thread (the Stripe webhook, for a first gift by card) beside a later Cash gift that was the one
// waiting. Fundraising's Recent gifts already said each gift's own source; this is that rule, read by both:
// a giving page is "Online form", a Stripe charge is "Stripe", else the method typed (Check, Card, Cash, ACH,
// DAF, Stock), else null (the screen says nothing rather than guess).
"use strict";

// `g` carries giving_page_id, stripe_payment_id and payment_method.
function giftSourceWord(g) {
  if (!g) return null;
  if (g.giving_page_id) return "Online form";
  if (g.stripe_payment_id) return "Stripe";
  const m = String(g.payment_method || "").trim();
  if (!/^(check|card|cash|ach|daf|stock)$/i.test(m)) return null;
  return /^(ach|daf)$/i.test(m) ? m.toUpperCase() : m[0].toUpperCase() + m.slice(1).toLowerCase();
}

module.exports = { giftSourceWord };
