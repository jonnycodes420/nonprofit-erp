// server/core/phone/routes.js · FIX-119. SETTINGS > NOTIFICATIONS > ON YOUR PHONE.
//
//   GET    /me/phone-alerts              what she chose here, her devices, and the key a browser signs up with
//   PUT    /me/phone-alerts              one or more of her choices
//   POST   /me/phone-alerts/devices      this browser said yes: { endpoint, keys }
//   POST   /me/phone-alerts/here         this browser is signed in again: { endpoint }
//   DELETE /me/phone-alerts/devices/:id  Remove
//   POST   /me/phone-alerts/test         "Send me a test alert"
// Hers alone: every read and write is by her own id and the organization she is in. A device's address and keys go in and
// never come out. Without a key pair the card isn't shown and every write is a 404.
"use strict";
const express = require("express");
const D = require("./devices"), PREFS = require("./prefs"), DOOR = require("./door"), A = require("./alerts");
const orgTime = require("../../../shared/numbers/orgTime");
const routers = { r1: express.Router() };

function mount(ctx) {
  const { query, requireAuth, wrap } = ctx, app = routers.r1;
  const DAMAGED = { error: "not_a_device", message: "This browser's answer couldn't be used, so alerts aren't on. Try again, or use another browser." };
  // Her own sign-in only: Steward's support is reading somebody else's organization, and an older token has no session to end.
  const closed = req => !D.vapid() || !!req.user.support || !req.user.sid || req.user.role === "volunteer_coordinator";
  const shut = (req, res) => { if (!closed(req)) return false; req.audit.skip("phone alerts are not available"); res.status(404).json({ error: "not_available", message: "Phone alerts aren't available." }); return true; };

  const answer = async req => {
    const key = D.vapid(), u = req.user, prefs = await PREFS.prefsFor(query, u.orgId, u.userId);
    const [devices, calendar, last30] = await Promise.all([D.live(query, u.orgId, u.userId, key), DOOR.hasCalendar(query, u.orgId, u.userId), PREFS.last30(query, u, prefs)]);
    const { from, timezone, bellCents, ...on } = prefs;
    const scoped = require("../../auth/portfolio").isScoped(u);
    return { available: true, publicKey: key.publicKey, on, sizes: [...new Set([...PREFS.SIZES, prefs.giftCents])].sort((a, b) => a - b), last30: { ...last30, days: PREFS.DAYS }, calendar, imports: !scoped,
      devices: devices.map(d => ({ id: d.id, name: d.name, kind: d.kind, since: orgTime.orgToday({ timezone }, new Date(d.added_at)), here: d.session_id === u.sid })) };
  };

  app.get("/me/phone-alerts", requireAuth, wrap(async (req, res) => res.json(closed(req) ? { available: false } : await answer(req))));
  app.put("/me/phone-alerts", requireAuth, wrap(async (req, res) => {
    if (shut(req, res)) return;
    if (!(await PREFS.save(query, req.user, req.body))) return res.status(400).json({ error: "nothing_to_save", message: "Nothing to save." });
    req.audit.action("changed their phone alerts");
    res.json(await answer(req));
  }));
  app.post("/me/phone-alerts/devices", requireAuth, wrap(async (req, res) => {
    if (shut(req, res)) return;
    const device = D.readDevice(req.body);
    if (!device) return res.status(400).json(DAMAGED);
    if (!(await D.add(query, req.user, device, req.headers["user-agent"], D.vapid()))) return res.status(409).json({ error: "too_many", message: `Alerts already go to ${D.MOST} devices. Remove one first.` });
    req.audit.action("turned on phone alerts");
    res.json(await answer(req));
  }));
  app.post("/me/phone-alerts/here", requireAuth, wrap(async (req, res) => {
    req.audit.skip("the browser saying it is here");
    const endpoint = req.body && req.body.endpoint;
    if (D.vapid() && typeof endpoint === "string" && endpoint.length <= 2048) await D.here(query, req.user, endpoint, D.vapid(), !closed(req));
    res.json({ ok: true });
  }));
  app.delete("/me/phone-alerts/devices/:id", requireAuth, wrap(async (req, res) => {
    if (shut(req, res)) return;
    if (!(await D.remove(query, req.user.orgId, req.user.userId, req.params.id)).length) return res.status(404).json({ error: "not_found", message: "That device is already gone." });
    req.audit.action("removed a phone from their alerts");
    res.json(await answer(req));
  }));
  app.post("/me/phone-alerts/test", requireAuth, wrap(async (req, res) => {
    if (shut(req, res)) return;
    req.audit.skip("a test alert to oneself");
    const { status, sentence } = await A.sendTest(req.user);
    res.status(status).json(status === 200 ? { ok: true, sentence } : { error: "not_sent", message: sentence });
  }));
}
module.exports = { routers, mount };
