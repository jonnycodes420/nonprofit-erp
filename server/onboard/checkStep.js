// server/onboard/checkStep.js · PAYCHECK-1 item 1. SHE SIGNS AND PAYS BY MAILED CHECK: NO CARD, NO CHECKOUT.
//
// The card step asks Stripe's Checkout for a card. This asks for nothing: the same subscription on the same terms
// (the order's price, inline on the band's own product; the first charge date as trial_end), except Stripe emails an
// invoice on each date (collection_method send_invoice) and charges no one. Then the order completes exactly as when
// a card goes in (startComplete.js): paper done, the setup fee on the first real invoice, her account, her signed copy.
// An org already paying by card moves its own subscription to invoices, so its card is never charged after she
// chose a check.
//
// Stripe refusing is the card step's failure (cardStep.failed): her signature stays, and she can try again.
"use strict";
const { DAYS_TO_PAY } = require("../../shared/billing/payByCheck");
const LT = require("./linkTruth");

const INVOICED = { collection_method: "send_invoice", days_until_due: DAYS_TO_PAY };

// She opened Checkout first and came back for a check: that Checkout is closed, so a second tab can't start a second
// subscription. False when its card already went in: then the order is a card order, and the webhook completes it.
async function closeCheckout(stripe, link) {
  if (!link.stripe_session_id) return true;
  const s = await stripe.checkout.sessions.retrieve(link.stripe_session_id);
  if (s.status === "complete") return false;
  if (s.status === "open") await stripe.checkout.sessions.expire(s.id);
  return true;
}

// { ok } or { cardIn: true }. Throws what Stripe says. `own` is the subscription this order made on an earlier try whose
// save failed: Stripe forgets the idempotency key after about a day, so it is used, not made again (FIX-175).
async function start(d, { link, org, product, own = null }) {
  const { billingStripe: stripe } = d;
  if (!(await closeCheckout(stripe, link)) || (own && own.collection_method === "charge_automatically")) return { cardIn: true };
  const FOOT = require("../../shared/billing/invoiceFooter");
  if (link.order_json.subscribed) {
    if (!org.stripe_subscription_id) throw new Error("This org has no Stripe subscription to move to invoices.");
    await stripe.subscriptions.update(org.stripe_subscription_id, INVOICED);
    await FOOT.ensure(stripe, org.billing_customer_id);
    return { ok: true };
  }
  const had = org.billing_customer_id;
  const customer = await d.customerFor(link, org);   // startRoutes: made with the footer when new
  if (had) await FOOT.ensure(stripe, customer);
  const pieces = require("./orderRoutes").checkoutPieces(link, product);
  const metadata = { startLinkId: link.id, orgId: org.id, plan: pieces.plan };
  // Idempotent: two tabs, or a retry after an answer that never arrived, are one subscription.
  const sub = own || await stripe.subscriptions.create({ customer, ...INVOICED, items: [pieces.lineItem], trial_end: LT.trialEnd(new Date(link.first_charge_at)), metadata },
    { idempotencyKey: `order-check-${link.id}` });
  await require("./startComplete").onCheckoutCompleted({ id: `check:${link.id}`, mode: "subscription", customer, subscription: sub.id, metadata }, { payBy: "check" });
  return { ok: true };
}

module.exports = { start };
