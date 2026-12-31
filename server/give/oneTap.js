// server/give/oneTap.js · FIX-247. ONE OPENING OF A ONE-TAP LINK IS ONE PAYMENT, AND ONLY A REFUSAL IS CALLED ONE.
//
// Every ask from one opening carries one key, so Stripe answers a second ask with the first payment. The key is made from the
// part of the session its signature covers, so the same session written another way is still the same key. Stripe keeps a key
// for 24 hours, longer than the session lasts, and refuses it with other details: that is "we don't know", never a refusal.
"use strict";
const crypto = require("crypto");
const { contactLine, orgToAsk } = require("./stripeRefusal");

const keyOf = session => "one-tap:" + crypto.createHash("sha256").update(String(session).split(".")[0]).digest("hex");

// Asked once and once more by Stripe's client, under the same key. Its limit covers the wait for an answer to start, so a second
// clock covers one that starts and stops half way. Past either, the payment may still have been made. The first try has nearly
// all of it: a second one is turned away while the first is still being paid, so a short first try gives up on a slow payment.
const LIMITS = { askMs: 20000, allMs: 22000 };
function ask(create, session) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error("Stripe's answer to a one-tap gift never finished"), { type: "StripeConnectionError" })), LIMITS.allMs); });
  return Promise.race([create({ idempotencyKey: keyOf(session), timeout: LIMITS.askMs, maxNetworkRetries: 1 }), late]).finally(() => clearTimeout(timer));
}

// Whether Stripe said no, so nothing was paid. A declined card always is. A request Stripe wouldn't take (a saved card that is
// gone) is one only on the first ask: once an answer has been missed, it says nothing of the payment before it. A key still in
// use, or used with other details, comes as one of these too and never counts.
function refused(e, { again = false } = {}) {
  if (!e) return false;
  if (e.type === "StripeCardError") return true;
  return !again && e.type === "StripeInvalidRequestError" && [400, 404].includes(e.statusCode) && !/idempotency/i.test(`${e.code || ""} ${e.message || ""}`);
}

// What she reads when nobody knows: her receipt, when this organization's receipts really go out, else who to ask.
// `used`: she opened a link that was opened before, on a page that can't tell whether she gave then.
async function noAnswer({ query, coverFeePayload }, orgId, { used = false } = {}) {
  const words = await import("../../shared/giftStartWords.js"), noAnswerSentence = used ? words.usedLinkSentence : words.noAnswerSentence;
  try {
    const o = await orgToAsk(query, orgId);
    const { receiptsEmailed } = await coverFeePayload(o);
    return noAnswerSentence({ receipts: receiptsEmailed, contact: contactLine(o, "To find out") });
  } catch (e) { console.error("[give] one-tap: who to ask could not be read:", e.message); return noAnswerSentence(); }
}

module.exports = { keyOf, ask, refused, noAnswer, LIMITS };
