// server/org/brandUses.js · COMMS-4. THE BRAND, WHERE IT SHOWS.
//
//   GET /org/hero      the photo Home opens on (HUB-1: Home only; no hub has a photo header). In order: the one
//                      the org chose with Change photo (orgs.home_photo), a landscape for a Kind=Demo org
//                      (server/shared/landscapes.js), else the real photo Steward picks for its kind of work
//                      (FIX-82). Never a flat color.
//   GET  /org/landscapes   Steward's six landscapes, for the setup step's picker (THREAD-4)
//   POST /org/home-photo   Change photo on Home (admins): { mediaId } a photo in Brand and photos, { landscape }
//                      one of Steward's landscapes, or { reset: true } to let Steward pick again.
//   brand-uses         the figure behind "on N pages and emails": each one, by name. The list is the one
//                      Everything you've made shows; Money and Outreach hand theirs over (sourceModules.js).
"use strict";
const express = require("express");
const { query, run } = require("../../db");
const routers = { r1: express.Router() };

// FIX-82 item 1: Steward's own photo for an org's kind of work (the group its mission names; the catalog lists a wide
// one first), at its full size. The one photo an org that never picked one gets, on Home and on its giving page.
async function stockPhotoFor(orgId, base = "") {
  const S = await import("../../shared/stockPhotos.js");
  const group = await require("../../routes/stockPhotos").orgGroup(orgId);
  const p = S.STOCK_PHOTOS.find(x => x.group === group) || S.STOCK_PHOTOS[0];
  return { url: `${base}/stock-photos/full/${encodeURIComponent(p.id)}`, alt: p.alt, stock: true };
}

// In order: the one she chose with Change photo (while it is still in her library), a landscape for a demo org, else
// Steward's own photo for her kind of work. FIX-82 item 1: with no photo chosen it is never one of hers picked for her:
// the fleet's org opened on a plain gradient because the newest photo in its library didn't load. `fallback` is
// Steward's own photo, which Home draws if the one named here doesn't load, so Home never shows an empty slot.
async function heroPhoto(orgId, base) {
  const L = require("../shared/landscapes");
  const landscape = p => ({ url: `${base}/landscapes/${encodeURIComponent(p.id)}`, alt: p.alt, stock: true, landscape: p.id });
  const [org] = await query(`SELECT home_photo, org_kind FROM orgs WHERE id=?`, [orgId]);
  const chosen = String((org && org.home_photo) || "");
  const stock = await stockPhotoFor(orgId, base);
  const withFallback = p => (p.url === stock.url ? p : { ...p, fallback: stock.url });
  if (chosen.startsWith("media:")) {
    const mine = (await require("../shared/publicFacts").libraryPhotos(orgId, 500)).find(p => p.id === chosen.slice(6));
    if (mine) return withFallback({ url: mine.url, alt: mine.alt || mine.title || "", stock: false, chosen: true });
  }
  if (chosen.startsWith("landscape:") && L.byId(chosen.slice(10))) return withFallback({ ...landscape(L.byId(chosen.slice(10))), chosen: true });
  if (require("../orgs/orgKind").isDemoOrg(org) && L.pickFor(orgId)) return withFallback(landscape(L.pickFor(orgId)));   // Jonathan, 20 Dec: a demo org always opens on a landscape
  return stock;
}

function mount(ctx) {
  const { requireAuth, requireAdmin, checkWriteAccess, wrap } = ctx;
  routers.r1.get("/org/hero", requireAuth, wrap(async (req, res) => {
    res.json({ photo: await heroPhoto(req.user.orgId, `${req.protocol}://${req.get("host")}`) });
  }));
  // THREAD-4 item 4: Steward's landscapes, for the setup step's picker (each one's small cut for the tile).
  routers.r1.get("/org/landscapes", requireAuth, wrap(async (req, res) => {
    const L = require("../shared/landscapes");
    res.json({ landscapes: L.LANDSCAPES.map(l => ({ id: l.id, alt: l.alt, url: `/landscapes/${l.id}` })), current: (await heroPhoto(req.user.orgId, "")) });
  }));
  // HUB-1 item 3: Change photo on Home. Admins only (requireAdmin answers 403 to anybody else; Home shows them no button).
  routers.r1.post("/org/home-photo", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const b = req.body || {}, orgId = req.user.orgId;
    let ref = null;
    if (b.mediaId) {
      const [m] = await query(`SELECT id FROM media_items WHERE id=? AND org_id=? AND kind='photo' AND removed_at IS NULL`, [String(b.mediaId), orgId]);
      if (!m) return res.status(404).json({ error: "not_found", sentence: "That photo isn't in your Brand and photos." });
      ref = `media:${m.id}`;
    } else if (b.landscape) {
      if (!require("../shared/landscapes").byId(String(b.landscape))) return res.status(404).json({ error: "not_found", sentence: "That photo isn't one of Steward's." });
      ref = `landscape:${b.landscape}`;
    } else if (b.skip === true) {
      // THREAD-4 item 4: Skip in setup keeps a landscape: the one the morning email already shows (pickFor), now Home's too.
      ref = `landscape:${require("../shared/landscapes").pickFor(orgId).id}`;
    } else if (b.reset !== true) return res.status(400).json({ error: "bad_request", sentence: "Pick a photo first." });
    await run(`UPDATE orgs SET home_photo=? WHERE id=?`, [ref, orgId]);
    res.json({ photo: await heroPhoto(orgId, `${req.protocol}://${req.get("host")}`) });
  }));
}

const usesSource = ({ pages, emails }) => ({
  "brand-uses": {
    label: "Pages and emails that wear your brand",
    measure: () => "count",
    params: {},
    sentence: () => "Every page and email on Everything you've made. Each one wears your logo, name and colors.",
    js: async orgId => {
      const [p, e] = await Promise.all([pages(orgId), emails(orgId)]);
      return [...p.map(x => ({ ...x, detail: "Page" })), ...e.map(x => ({ ...x, detail: "Email" }))]
        .map(x => ({ id: x.id, type: "page", donor_id: null, name: x.title, date: null, amount: null, detail: x.detail }));
    },
  },
});

module.exports = { routers, mount, heroPhoto, stockPhotoFor, usesSource };
