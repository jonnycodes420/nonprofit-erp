// server/webhooks/stripe/reads.js · FIX-157. WHAT THE DONATION WEBHOOK ASKS STRIPE HAS TEN SECONDS TO ARRIVE.
//
// A message keeps one of a few places while it is handled (server/shared/places.js). Stripe's own client waits 80 seconds
// and tries three times, so a few answers that never came would have stopped everybody's gifts. Past READ_MS the read
// fails like any other, and the handler does what it already does without an answer. Reads only (retrieve, list): a change
// sent to Stripe is never given up on half way.
"use strict";
const READ_MS = 10000;

const inTime = (asked, what) => {
  let timer;
  return Promise.race([asked, new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error(`Stripe did not answer ${what} in ${READ_MS / 1000} seconds`), { code: "stripe_slow" })), READ_MS); })])
    .finally(() => clearTimeout(timer));
};

// The same client, with that limit on every retrieve and list, however deep (stripe.charges, stripe.checkout.sessions).
function quickReads(at, name = "") {
  if (!at) return at;
  return new Proxy(at, { get(target, key) {
    const v = Reflect.get(target, key, target);
    if ((key === "retrieve" || key === "list") && typeof v === "function") return (...args) => inTime(v.apply(target, args), `${name}${key}`);
    if (typeof v === "function") return v.bind(target);
    return v && typeof v === "object" && typeof key === "string" && !key.startsWith("_") ? quickReads(v, `${name}${key}.`) : v;
  } });
}
// Stripe answered, and there is no such thing. Anything else that goes wrong is a question that was never answered.
const saidNobody = e => !!e && e.code === "resource_missing";

module.exports = { quickReads, saidNobody, READ_MS };
