// server/webhooks/stripe/index.js · POST /stripe/webhook, the donation webhook's one door. The raw body, the
// signature check and the answer are here; each event family is asked in the order its branch
// held in the one handler.
//
// SPLIT-7: moved VERBATIM from routes/webhooks.js. Nothing in it changed.
//
// routes/webhooks.js mounts it: its router sits inside routes/webhooks.js's r0, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const express = require("express");
const { asPayment } = require("./linkPayer");   // FIX-323
const { quickReads } = require("./reads");
const { onlineGifts } = require("../../shared/places");   // FIX-157

const routers = {
  r0: express.Router(),
};

function mount(ctx) {
const {
  checkoutEvents, disputeEvents, giftEvents, query, refundEvents, sameGift, stripe, subscriptionEvents,
} = ctx;
sameGift.mount(ctx, { giftEvents, refundEvents, disputeEvents });   // CONNECT-5 item 3
let app = routers.r0;

// FIX-44 · A BAD BODY IS A CLEAN 400, AND SAYS WHY IN ONE LOG LINE. The raw
// parser's own error (a body past the limit, a broken stream) used to fall
// through to the final handler as a 500, and a real Stripe event past the old
// 100kb default would have been retried by Stripe for days. tenant-matrix's
// anonymous probe of this route twice got ECONNRESET on CI (RECONCILE-1,
// FIX-43); it never reproduced locally (300 bad bodies, server up), so each
// refusal now names what it saw: the next one tells us whether the request
// arrived at all.
const stripeWebhookRaw = express.raw({ type: "application/json", limit: "1mb" });
function stripeWebhookRefused(req, reason) {
  console.warn(`[stripe-webhook] refused (${reason}): ${req.headers["content-length"] || "?"} bytes, content-type ${req.headers["content-type"] || "none"}, signature ${req.headers["stripe-signature"] ? "present" : "absent"}, connection ${req.headers.connection || "none"}`);
}
// Stripe webhook must receive raw body — register BEFORE express.json()
app.post("/stripe/webhook", (req, res, next) => stripeWebhookRaw(req, res, err => {
  if (!err) return next();
  stripeWebhookRefused(req, err.type || err.code || "unreadable body");
  return res.status(400).json({ error: "Webhook body could not be read." });
}), async (req, res) => {
  if (!stripe) return res.status(503).json({ error: "Stripe not configured" });
  const sig = req.headers["stripe-signature"];
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    stripeWebhookRefused(req, sig ? "signature did not verify" : "no signature");
    return res.status(400).json({ error: `Webhook signature failed: ${err.message}` });
  }

  // FIX-157: a few at a time, across every organization. One that waits here has asked for no database connection, and it is
  // still saved when Stripe has hung up on it. Only a message Stripe signed gets this far.
  // A declined card takes two places: it keeps its own lock and the person's while it asks for more (declinedGift.js).
  // A card somebody changed takes none: it holds no connection while Stripe makes the change and tries the payment, which
  // may take minutes, and no gift is saved here (the payment is told in a message of its own).
  if (event.type === "checkout.session.completed" && event.data.object.mode === "setup") return handle(event, res);
  await onlineGifts(() => handle(event, res), event.type === "payment_intent.payment_failed" ? 2 : 1);
});
// FIX-323: a finished checkout on a link Steward made is a gift, by the payment's own path, and then goes on as it always did.
// If that fails it is told again.
async function linkPaid(event) {
  try {
    const paid = await asPayment({ query, stripe: quickReads(stripe) }, event);
    if (paid) await giftEvents(paid, { json: () => true });
  } catch (e) { e.tellAgain = true; throw e; }
}
async function handle(event, res) {
  try {
    if (await sameGift.hold(event)) return res.json({ received: true, question: true });   // CONNECT-5: on a payment still being asked about
    await linkPaid(event);
    if (await giftEvents(event, res)) return;   // SPLIT-7: read in place from server/webhooks/stripe/gifts.js
    if (await checkoutEvents(event, res)) return;   // SPLIT-7: read in place from server/webhooks/stripe/checkout.js
    if (await refundEvents(event, res)) return;   // SPLIT-7: read in place from server/webhooks/stripe/refunds.js
    if (await disputeEvents(event, res)) return;   // SPLIT-7: read in place from server/webhooks/stripe/disputes.js
    if (await subscriptionEvents(event, res)) return;   // SPLIT-7: read in place from server/webhooks/stripe/subscriptions.js
  } catch (err) {
    console.error("Webhook processing error:", err);
    // FIX-157: a payment that could not be saved is asked for again: Stripe tells it for up to three days. One that was saved
    // before the error answers "duplicate" next time. The other kinds have not been checked for running twice, so they answer 200.
    // FIX-199: and so does one that wrote nothing because Stripe couldn't say whether a plan is still paused (tellAgain).
    // FIX-205, FIX-207: and a refund or a dispute, whatever went wrong. One already on file writes nothing the next time.
    // FIX-235: and a changed card, when Stripe couldn't say how the gift is before the late payment was asked for.
    // FIX-323: and a finished checkout on a link Steward made, whose gift could not be written (linkPaid).
    // FIX-161: and a paid renewal of a plan Steward lost, when any step of putting it back failed (server/core/planBack.js).
    if (event.type === "payment_intent.succeeded" || /^charge\.(refunded|dispute\.)/.test(event.type) || err.tellAgain) return res.headersSent ? undefined : res.status(500).end();
  }

  res.json({ received: true });
}
}

module.exports = {
  routers, mount,
};
