// routes/finance.js — where Steward Finance's routes are mounted. SPLIT-4 moved them out.
//
// SPLIT-4: the 93 routes that lived here, and the helpers only they used, were
// moved VERBATIM into server/finance/, one family per module: overview,
// connections, meetings, emailMarketing, bookkeeping and ledger, with
// connectionSeams for what connections and bookkeeping both read. Nothing in
// them changed. A new finance route goes in its family's module, never here:
// this file only shrinks (scripts/ci/arch-check.js "split-shells"), and each
// module may grow to 1,500 lines like any file.
//
// How it is wired, so it behaves exactly as the one file did:
//   * server.js still mounts routers.r0 at the same one place. Each module's
//     router sits inside it in the order below, which is the order its routes
//     held in the one file, so Express tries every route in the order it did
//     (scripts/ci/route-diff.js checks it against main).
//   * server.js still calls mount() once, at the end of boot. mountAll() mounts
//     each module after the ones it reads: what a module's mount() hands back,
//     the next one finds on ctx.
//   * The functions other files read from here (the meetings brief, the email
//     tool's pull, the token seam, the QuickBooks and Xero ticks) are still
//     exported from here, from the module that now holds each.
// Tests read the old file through readSource("server.js") and
// splitText("routes/finance.js") (scripts/lib/readSource.js).
const express = require("express");

const routers = {
  r0: express.Router(),
};

// The order Express tries them in: the order the routes held in the one file.
routers.r0.use(require("../server/finance/overview").routers.r0);
routers.r0.use(require("../server/finance/connections").routers.r0);
routers.r0.use(require("../server/finance/meetings").routers.r0);
routers.r0.use(require("../server/finance/emailMarketing").routers.r0);
routers.r0.use(require("../server/finance/bookkeeping").routers.r0);
routers.r0.use(require("../server/finance/ledger").routers.r0);

// The order they mount in: each after the ones it reads.
const MODULES = [
  "../server/finance/connectionSeams",   // what connections and bookkeeping both read
  "../server/finance/overview",
  "../server/finance/connections",
  "../server/finance/meetings",
  "../server/finance/emailMarketing",
  "../server/finance/bookkeeping",
  "../server/finance/ledger",            // reads payoutReconcile and ON_NO_DEPOSIT from overview
];
function mountAll(ctx) {
  const shared = Object.assign({}, ctx);
  for (const m of MODULES) Object.assign(shared, require(m).mount(shared));
}

module.exports = {
  routers, mount: mountAll,
  // The daily pull, published to routes/jobs.js. It rides the existing tick;
  // INT-3 adds no second scheduler.
  meetingBrief: (...args) => require("../server/finance/meetings").meetingBrief(...args),
  composeTodayMeetings: (...args) => require("../server/finance/meetings").composeTodayMeetings(...args),
  processEmailMarketing: (...args) => require("../server/finance/emailMarketing").processEmailMarketing(...args),
  accessTokenFor: (...args) => require("../server/finance/connections").accessTokenFor(...args),
  processQboAutoSync: (...args) => require("../server/finance/bookkeeping").processQboAutoSync(...args),
  processQboAutoRead: (...args) => require("../server/finance/bookkeeping").processQboAutoRead(...args),
  processXeroAutoSync: (...args) => require("../server/finance/bookkeeping").processXeroAutoSync(...args),
};
