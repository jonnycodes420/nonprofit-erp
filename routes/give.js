// routes/give.js — where Steward Give's routes are mounted. SPLIT-3 moved them out.
//
// FIX-1 moved these routes here VERBATIM from server.js. SPLIT-3 moved them on,
// VERBATIM, into server/give/ by family: public (the public requests), sources
// (Connections, the register, giving sources), pages (giving pages and the
// builder), p2p, checkout, recurring (staff side), portal, portalSettings and
// accounts (donor accounts and the network), with helpers.js for what more than
// one of them reads. Nothing in them changed. A new giving route goes in its
// family's file (or a new module beside it), never here.
//
// How it is wired, so it behaves exactly as the one file did:
//   * server.js still mounts routers.r0 and routers.r1 at the same two places.
//     Each family's routers sit inside them in the order below, the order the
//     routes had in the one file (scripts/ci/route-diff.js checks it against main).
//   * server.js still calls mount() once, at the end of boot. It mounts
//     helpers.js first, then each family, each handing back what the next reads.
//   * routes/give.js only shrinks (arch-check split-shells). The files in
//     server/give/ may grow to the 1,500-line rule (big-files).
// Tests read the moved code through readSource("server.js"); readSource("routes/give.js")
// reads this file whole, as it was before SPLIT-3 (scripts/lib/readSource.js).
const express = require("express");

const routers = {
  r0: express.Router(),
  r1: express.Router(),
};
// SPLIT-3 layout: the order Express tries them in. Each family's routes sit at
// the place they held in the one file, so two routes that can answer the same
// request keep their order (scripts/ci/route-diff.js checks it against main).
routers.r0.use(require("../server/give/public").routers.r0);
routers.r1.use(require("../server/give/sources").routers.r1);
routers.r1.use(require("../server/give/public").routers.r1);
routers.r1.use(require("../server/give/pages").routers.r1);
routers.r1.use(require("../server/give/p2p").routers.r1);
routers.r1.use(require("../server/give/checkout").routers.r1);
routers.r1.use(require("../server/give/public").routers.r1_2);
routers.r1.use(require("../server/give/recurring").routers.r1);
routers.r1.use(require("../server/give/portal").routers.r1);
routers.r1.use(require("../server/give/portalSettings").routers.r1);
routers.r1.use(require("../server/give/accounts").routers.r1);
// SPLIT-3 end

// Allowlisted video providers, server-side ID parsing ONLY (§4). Module scope
// and exported: the media library (routes/media.js) adds videos through it.
function parseVideoRef(url) {
  const s = String(url || "").trim().slice(0, 300);
  let m = /^https?:\/\/(?:www\.)?youtube\.com\/watch\?(?:.*&)?v=([A-Za-z0-9_-]{6,20})/.exec(s)
    || /^https?:\/\/youtu\.be\/([A-Za-z0-9_-]{6,20})/.exec(s)
    || /^https?:\/\/(?:www\.)?youtube\.com\/embed\/([A-Za-z0-9_-]{6,20})/.exec(s);
  if (m) return { provider: "youtube", videoId: m[1] };
  m = /^https?:\/\/(?:www\.)?vimeo\.com\/(\d{6,12})/.exec(s);
  if (m) return { provider: "vimeo", videoId: m[1] };
  return null;
}

// SPLIT-3 mountAll: the modules moved out of this file, each handing back what
// the ones after it read (helpers first).
const MODULES = [
  "../server/give/helpers",
  "../server/give/public",
  "../server/give/p2p",
  "../server/give/sources",
  "../server/give/checkout",
  "../server/give/recurring",
  "../server/give/pages",
  "../server/give/portalSettings",
  "../server/give/portal",
  "../server/give/accounts",
];
function mountAll(ctx) {
  const shared = Object.assign({}, ctx, { parseVideoRef });
  for (const m of MODULES) Object.assign(shared, require(m).mount(shared));
}
// SPLIT-3 end

module.exports = { routers, mount: mountAll, parseVideoRef };
