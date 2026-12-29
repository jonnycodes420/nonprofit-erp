// server/give/stripeReceipt.js · HONEST-12 item 2. THE THANK-YOU NAMES STRIPE'S RECEIPT ONLY WHEN STRIPE SENDS ONE.
//
// Fleet (staging, 10 Dec): "With Receipts verified Off in both Settings and Giving Pages, a fresh $10 test gift
// (ref G-E84C847E) still produced the confirmation line 'Stripe will email you a receipt for the payment.'" The
// thank-you said it for every one-time return (`!recurringBack`), without asking Stripe anything.
//
// What Stripe does (docs.stripe.com/receipts, "Connect receipts"): for a direct charge, Stripe emails its receipt
// when the payment succeeds IN LIVE MODE and either the payment carries `receipt_email` or the connected account has
// "Successful payments" on. Stripe's API does not expose that account setting, so the only case Steward can know is
// the first one: the Checkout session Stripe returns is live, is a one-time payment, and its PaymentIntent carries a
// receipt address. A test-mode payment (every staging gift) gets no Stripe email, and a monthly checkout has no
// `receipt_email`. Anything Steward can't confirm with Stripe says nothing about a receipt.
"use strict";

// The pure rule, on the session Stripe returned with its payment (server/core/checkoutGift.js).
function stripeSendsReceipt(session) {
  if (!session || session.livemode !== true || session.mode !== "payment") return false;
  const pi = session.payment_intent;
  return !!(pi && typeof pi === "object" && String(pi.receipt_email || "").trim());
}

module.exports = { stripeSendsReceipt };
