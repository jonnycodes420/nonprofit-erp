// routes/billing.js — where sign-in, billing and super-admin routes are mounted. SPLIT-7 moved them out.
//
// SPLIT-7: the 68 routes that lived here, and the helpers only they used, were
// moved VERBATIM into server/billing/, one module per family: sign-in, plans,
// orders, Lost & Found, and the super admin's checks, orgs and metrics. Nothing in
// them changed. A new route goes in its family's module, never here: this file only
// shrinks (scripts/ci/arch-check.js "split-shells"), and each module may grow to
// 1,500 lines like any file.
//
// How it is wired, so it behaves exactly as the one file did:
//   * server.js still mounts routers.r0 and routers.r1 at the same two places. Each
//     module's router sits inside them in the order below, the order its first route
//     held in the one file. Two routes that can answer the same request keep the
//     order they had (scripts/ci/route-diff.js checks it against main).
//   * server.js still calls mount() once, at the end of boot. mountAll() mounts
//     each module after the ones it reads: what a module's mount() hands back,
//     the next one finds on ctx.
// Tests read the old file through readSource("server.js") and
// splitText("routes/billing.js") (scripts/lib/readSource.js).
const express = require("express");

const routers = {
  r0: express.Router(),
  r1: express.Router(),
};

// The order Express tries them in: the order the routes held in the one file.
routers.r0.use(require("../server/billing/plans").routers.r0);
routers.r0.use(require("../server/billing/adminOps").routers.r0);
routers.r1.use(require("../server/onboard/routes").routers.r1);   // ONBOARD-1: start links, staged imports
routers.r1.use(require("../server/billing/signIn").routers.r1);
routers.r1.use(require("../server/billing/adminOps").routers.r1);
routers.r1.use(require("../server/billing/plans").routers.r1);
routers.r1.use(require("../server/billing/orders").routers.r1);
routers.r1.use(require("../server/billing/adminOrgs").routers.r1);
routers.r1.use(require("../server/billing/lostAndFound").routers.r1);
routers.r1.use(require("../server/billing/adminMetrics").routers.r1);

// The order they mount in: each after the ones it reads.
const MODULES = [
  "../server/billing/signIn",
  "../server/billing/plans",
  "../server/billing/orders",
  "../server/billing/lostAndFound",
  "../server/billing/adminOps",
  "../server/billing/adminOrgs",
  "../server/billing/adminMetrics",
];
function mountAll(ctx) {
  const shared = Object.assign({}, ctx);
  for (const m of MODULES) Object.assign(shared, require(m).mount(shared));
}

module.exports = {
  routers, mount: mountAll,
};
