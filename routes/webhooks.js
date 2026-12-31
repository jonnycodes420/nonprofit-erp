// routes/webhooks.js — where the webhooks' routes are mounted. SPLIT-7 moved them out.
//
// SPLIT-7: the routes that lived here, and the helpers only they used, were moved
// VERBATIM into server/webhooks/, one module per provider, and the Stripe donation
// webhook into server/webhooks/stripe/, one module per family of events behind one
// door (index.js). Nothing in them changed. A new webhook goes in its provider's
// module, never here: this file only shrinks (scripts/ci/arch-check.js
// "split-shells"), and each module may grow to 1,500 lines like any file.
//
// How it is wired, so it behaves exactly as the one file did:
//   * server.js still mounts routers.r0 and routers.r1 at the same two places. Each
//     module's router sits inside them in the order below, the order its first route
//     held in the one file. Two routes that can answer the same request keep the
//     order they had (scripts/ci/route-diff.js checks it against main).
//   * server.js still calls mount() once, at the end of boot. mountAll() mounts
//     each module after the ones it reads: what a module's mount() hands back,
//     the next one finds on ctx.
//   * recordUnsubscribe, which other files read from here, is still exported from
//     here, from the module that now holds it.
// Tests read the old file through readSource("server.js") and
// splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const express = require("express");

const routers = {
  r0: express.Router(),
  r1: express.Router(),
};

// The order Express tries them in: the order the routes held in the one file.
routers.r0.use(require("../server/webhooks/stripe").routers.r0);
routers.r0.use(require("../server/webhooks/resend").routers.r0);
routers.r0.use(require("../server/webhooks/mailchimp").routers.r0);
routers.r0.use(require("../server/webhooks/paypal").routers.r0);
routers.r0.use(require("../server/webhooks/steward").routers.r0, require("../server/webhooks/connectionIn").routers.r0);
routers.r1.use(require("../server/webhooks/unsubscribe").routers.r1);
routers.r1.use(require("../server/webhooks/stripe/connect").routers.r1);
routers.r1.use(require("../server/webhooks/inbound").routers.r1);

// The order they mount in: each after the ones it reads.
const MODULES = [
  "../server/webhooks/stripe/shared",
  "../server/webhooks/stripe/gifts",
  "../server/webhooks/stripe/checkout",
  "../server/webhooks/stripe/refunds",
  "../server/webhooks/stripe/disputes",
  "../server/webhooks/stripe/subscriptions",
  "../server/webhooks/stripe",
  "../server/webhooks/resend",
  "../server/webhooks/paypal",
  "../server/webhooks/steward",
  "../server/webhooks/unsubscribe",
  "../server/webhooks/mailchimp",
  "../server/webhooks/stripe/connect",
  "../server/webhooks/inbound", "../server/webhooks/connectionIn",
];
function mountAll(ctx) {
  const shared = Object.assign({}, ctx);
  for (const m of MODULES) Object.assign(shared, require(m).mount(shared));
}

module.exports = {
  routers, mount: mountAll,
  recordUnsubscribe: (...args) => require("../server/webhooks/unsubscribe").recordUnsubscribe(...args),
};
