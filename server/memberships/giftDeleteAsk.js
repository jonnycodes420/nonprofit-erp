// server/memberships/giftDeleteAsk.js · SAFE-4 item 2. DELETING THE GIFT THAT PAID FOR A MEMBERSHIP ASKS ABOUT IT.
//
// Fleet (4 to 5 Dec): "Deleting the gift that paid for a membership does not cancel the membership."
// The membership stayed current with nothing paying for it. A membership is paid by one gift
// (memberships.gift_id; a renewal is its own row with its own gift), so when DELETE /gifts/:id
// names a gift that pays for a current membership, the delete needs her answer first:
//   ?membership=cancel   the membership is canceled today, or, when the gift renewed one, its renewal is undone (FIX-272:
//                        canceling took away the days already paid for before it). In the delete's own transaction
//                        (server/donors/gifts.js, core/renewalBack.js settle), so a delete that fails changes no membership;
//   ?membership=keep     the gift is deleted and the membership stays, as she chose;
//   asked=…              what the question was about, as it said. A yes to something else is asked again;
//   neither              409 membership_paid with the question, and nothing is written.
// It runs ahead of server/donors/gifts.js's DELETE (routes/crm.js mounts it first) and only ever asks or hands on.
"use strict";
const express = require("express");
const { ask: question } = require("./giftPaid");

const { rateLimit } = require("../auth/rateLimitStore");
const routers = { r1: express.Router() };
// Its own limiter beside the app-wide signed-in one (which CodeQL cannot see from here): a delete
// is a person's click, and 300 in 15 minutes per user is far past any of them.
const askLimiter = rateLimit("giftDeleteAskLimiter", {
  perReplica: true, windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => "user:" + ((req.user && req.user.userId) || "anon"),
  skip: () => process.env.TEST_MODE === "1" || process.env.DISABLE_RATE_LIMIT === "1",
});

function mount(ctx) {
  const { query, requireAuth, checkWriteAccess, wrap } = ctx;
  // Middleware on the path, not a second DELETE route: the route inventory (tenant-matrix, the route map)
  // holds one DELETE /gifts/:id, the real one, which this only ever hands on to.
  const ask = wrap(async (req, res, next) => {
    const q = await question({ query }, req.user.orgId, req.params.id, "delete", { answer: String(req.query.membership || ""), asked: String(req.query.asked || "") });
    return q ? res.status(409).json({ error: "membership_paid", ...q }) : next();
  });
  // Only the DELETE of the gift itself; anything else leaves this router at once ("router").
  const onlyTheDelete = (req, res, next) => (req.method === "DELETE" && (req.path === "/" || req.path === "") ? next() : next("router"));
  routers.r1.use("/gifts/:id", onlyTheDelete, requireAuth, askLimiter, checkWriteAccess, ask);
  return {};
}

module.exports = { routers, mount };
