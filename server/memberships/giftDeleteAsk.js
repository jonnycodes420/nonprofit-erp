// server/memberships/giftDeleteAsk.js · SAFE-4 item 2. DELETING THE GIFT THAT PAID FOR A MEMBERSHIP ASKS ABOUT IT.
//
// Fleet (4 to 5 Dec): "Deleting the gift that paid for a membership does not cancel the membership."
// The membership stayed current with nothing paying for it. A membership is paid by one gift
// (memberships.gift_id; a renewal is its own row with its own gift), so when DELETE /gifts/:id
// names a gift that pays for a current membership, the delete needs her answer first:
//   ?membership=cancel   the membership is cancelled today (./cancel.js, with its own Undo), then
//                        the gift is deleted as before;
//   ?membership=keep     the gift is deleted and the membership stays, as she chose;
//   neither              409 membership_paid with the question, and nothing is written.
// It runs ahead of server/donors/gifts.js's DELETE (routes/crm.js mounts it first) and only
// ever answers or hands on; the delete itself, its refusals and its Undo are unchanged.
"use strict";
const express = require("express");
const MC = require("./cancel");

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
  const { query, run, requireAuth, checkWriteAccess, wrap, staffWho } = ctx;
  // Middleware on the path, not a second DELETE route: the route inventory (tenant-matrix, the route map)
  // holds one DELETE /gifts/:id, the real one, which this only ever hands on to.
  const ask = wrap(async (req, res, next) => {
    const orgId = req.user.orgId;
    const [m] = await query(
      `SELECT m.id, m.expires_on::text AS expires_text, l.name AS level_name
         FROM memberships m JOIN membership_levels l ON l.id = m.level_id AND l.org_id = m.org_id
        WHERE m.org_id = ? AND m.gift_id = ? AND m.status IN ('active','grace') LIMIT 1`, [orgId, req.params.id]);
    if (!m) return next();
    const choice = String(req.query.membership || "");
    if (choice === "keep") return next();
    if (choice !== "cancel") {
      const ends = m.expires_text ? ` (current to ${MC.dayWords(m.expires_text)})` : "";
      return res.status(409).json({ error: "membership_paid", membershipId: m.id, level: m.level_name,
        message: `This gift paid for the ${m.level_name} membership${ends}. Cancel the membership too, or keep it?`,
        cancelLabel: "Delete and cancel the membership", keepLabel: "Delete, keep the membership" });
    }
    const r = await MC.cancel({ query, run }, { orgId, id: m.id, when: "today", who: await staffWho(req) });
    if (r.status !== 200) return res.status(r.status).json(r.body);
    return next();
  });
  // Only the DELETE of the gift itself; anything else leaves this router at once ("router").
  const onlyTheDelete = (req, res, next) => (req.method === "DELETE" && (req.path === "/" || req.path === "") ? next() : next("router"));
  routers.r1.use("/gifts/:id", onlyTheDelete, requireAuth, askLimiter, checkWriteAccess, ask);
  return {};
}

module.exports = { routers, mount };
