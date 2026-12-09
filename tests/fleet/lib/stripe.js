// tests/fleet/lib/stripe.js · MONEY-2. A giving-page gift as Stripe sends it, and a local Stripe that answers a refund.
//
// fire() signs an event with the scratch server's webhook secret (whsec_localtest) and posts it to /stripe/webhook,
// the door a live card gift comes in by. pageGift() is a payment_intent.succeeded for a giving page on the org's
// connected account. mock() answers POST /v1/refunds as made, on STRIPE_MOCK_PORT (tests/helpers.js). Sends nothing.
"use strict";
const http = require("http");
const crypto = require("crypto");
const stripeLib = require("stripe");
const { STRIPE_MOCK_PORT, BASE } = require("../../helpers");

async function fire(evt) {
  const payload = JSON.stringify(evt);
  const header = stripeLib.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" });
  const r = await fetch((BASE || "http://localhost:5601") + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload });
  return r.status;
}

// A card gift through giving page `pageId` on account `account`. Returns the payment intent id.
async function pageGift({ account, pageId, cents, email, name }) {
  const pi = "pi_" + crypto.randomBytes(8).toString("hex");
  const status = await fire({ id: "evt_" + crypto.randomBytes(8).toString("hex"), type: "payment_intent.succeeded", account,
    data: { object: { id: pi, object: "payment_intent", amount: cents, amount_received: cents, currency: "usd", receipt_email: email,
      metadata: { donor_name: name, donor_email: email, giving_page_id: pageId } } } });
  return { pi, status };
}

const calls = [];
function mock() {
  return new Promise(res => {
    const srv = http.createServer((req, r) => { let b = ""; req.on("data", d => b += d); req.on("end", () => {
      calls.push({ url: req.url, body: b });
      r.setHeader("content-type", "application/json");
      r.end(JSON.stringify(req.url.startsWith("/v1/refunds") ? { id: "re_" + crypto.randomBytes(6).toString("hex"), object: "refund", status: "succeeded" } : { ok: true }));
    }); });
    srv.on("error", () => res(null));
    srv.listen(STRIPE_MOCK_PORT, () => res(srv));
  });
}

module.exports = { fire, pageGift, mock, calls };
