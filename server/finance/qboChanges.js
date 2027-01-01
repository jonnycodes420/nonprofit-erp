// server/finance/qboChanges.js · FIX-296 part 2. THE ROUTES FOR A GIFT CHANGED AFTER IT WENT, AND FOR THE BANK QUESTION.
//
//   POST /qbo/changed/look     { giftId }               the first press: reads the receipt in QuickBooks, shows both sides
//   POST /qbo/changed/update   { giftId, token, key }   the second: sends it, if nothing moved in between
//   POST /qbo/changed/done     { giftId }               somebody made the change in QuickBooks by hand
//   POST /qbo/changed/read     {}                       reads the date and person of gifts sent before Steward kept them
//   POST /qbo/not-there        { giftId }               "Steward can't tell" was looked at, and it isn't in QuickBooks
//   POST /qbo/bank-choice      {}                       their last payout, both ways
// Every one is an admin's own press on one gift. Auto-sync, bulk actions and Atlas have no way in.
"use strict";
const express = require("express");
const routers = { r0: express.Router() };

function mount(ctx) {
  const { accessTokenFor, actor, checkWriteAccess, orgTz, requireAdmin, requireAuth, wrap } = ctx, app = routers.r0;
  const QS = () => require("../qbo/qboSync"), CH = require("../qbo/changed"), OUT = require("../qbo/outage");
  const ctxOf = async (req, res) => {
    const orgId = req.user.orgId, ready = await QS().readyToSync({ orgId, all: true, onlyConnected: true });
    if (!ready.ok) { res.status(ready.status).json({ error: ready.error, sentence: ready.sentence }); return null; }
    const c = ready.conn;
    if (OUT.waitUntil(OUT.keptOf(c))) { const s = await OUT.stateOf(orgId, c, ready.org); res.status(409).json({ error: "wait", sentence: s.sentence }); return null; }
    return { conn: c, orgId, realmId: String(c.realm_id), connId: c.id, map: ready.map, who: actor(req), tz: (await orgTz(orgId) || {}).timezone || "America/New_York",
      token: c.credentials_sealed ? force => accessTokenFor(orgId, c, "intuit", { force }) : null };
  };
  const answer = (res, out) => { const { _, ...x } = out; return x.ok ? res.json(x) : res.status(x.status || 409).json({ error: "not_changed", sentence: x.sentence }); };
  const one = (path, act) => app.post(path, requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const id = req.body && req.body.giftId ? String(req.body.giftId) : null;
    if (!id) return res.status(400).json({ error: "nothing_chosen", sentence: "Say which gift this is about." });
    const x = await ctxOf(req, res);
    if (!x) return;
    // One turn at a time for a company, whoever is writing: a run, an update, or somebody saying it's done.
    const lease = await QS().takeLease(x.conn);
    if (!lease) return res.status(409).json({ error: "busy", sentence: "Steward is sending to QuickBooks right now. Try again in a minute." });
    // The turn is given back before the answer goes, or the next press can arrive while this one still holds it and be told to wait.
    let out;
    try { out = await act({ ...x, lease }, id, req.body); } finally { await QS().dropLease(x.conn, lease); }
    answer(res, out);
  }));
  one("/qbo/changed/look", (x, id) => CH.look(x, id));
  one("/qbo/changed/update", (x, id, b) => CH.update(x, id, { token: String(b.token || ""), key: String(b.key || "") }));
  one("/qbo/changed/done", (x, id) => CH.done(x, id));
  one("/qbo/not-there", async (x, id) => (await require("../qbo/tries").notThere(x.orgId, x.realmId, id))
    ? { ok: true, sentence: "Steward will send it as new. Nothing was sent: press Sync when you're ready." } : { ok: false, sentence: "That one isn't on the list any more." });

  app.post("/qbo/changed/read", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const x = await ctxOf(req, res);
    if (!x) return;
    const s = await require("../qbo/standing").standing(x.orgId, x.conn);
    res.json(s.unreadIds.length ? await CH.catchUp(x, s.unreadIds) : { ok: true, left: 0, read: 0 });
  }));
  app.post("/qbo/bank-choice", requireAuth, requireAdmin, wrap(async (req, res) => {
    const x = await ctxOf(req, res);
    if (x) res.json({ ok: true, payout: await require("../qbo/bankChoice").lastPayout(x.orgId, x.map) });
  }));
}
module.exports = { mount, routers };
