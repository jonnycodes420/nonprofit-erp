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
  const p = S.homeStockFor(group);   // PHOTO-1: the group's Home photo, cut from its 3,840 px original
  return { url: `${base}/stock-photos/full/${encodeURIComponent(p.id)}`, alt: p.alt, stock: true, ...homeCuts(`stock:${p.id}`) };
}

// PHOTO-1 items 1, 3 and 4: every size Home draws, made ahead of time, and the tiny copy it draws blurred in its first
// frame. Steward's own are files on the app's own address (server/shared/photoCuts.js); an org's own were cut and
// stored when it was uploaded (routes/media.js homeCutsOf). `width` is the photo's own, so Home can say a small one is
// small. An org photo uploaded before PHOTO-1 has no cuts until scripts/ops/photo1-home-cuts.js makes them: until
// then Home asks for it the old way (`url` with ?w=). This GET makes and stores nothing.
function homeCuts(key) {
  const h = require("../shared/photoCuts").home(key);
  return h ? { cuts: h.cuts, blur: h.blur, width: h.width, height: h.height } : {};
}
function mediaCuts(m) {
  const c = m.home_cuts && typeof m.home_cuts === "object" ? m.home_cuts : null;
  const cuts = c && c.cuts ? Object.fromEntries(Object.entries(c.cuts).map(([w, id]) => [w, `/portal-assets/${id}`])) : null;
  return { ...(cuts ? { cuts, blur: c.blur || null } : {}), width: (c && c.width) || m.width || null, height: (c && c.height) || m.height || null };
}

// In order: the one she chose with Change photo (while it is still in her library), a landscape for a demo org, else
// Steward's own photo for her kind of work. FIX-82 item 1: with no photo chosen it is never one of hers picked for her:
// the fleet's org opened on a plain gradient because the newest photo in its library didn't load. `fallback` is
// Steward's own photo, which Home draws if the one named here doesn't load, so Home never shows an empty slot.
async function heroPhoto(orgId, base) {
  const L = require("../shared/landscapes");
  const landscape = p => ({ url: `${base}/landscapes/${encodeURIComponent(p.id)}`, alt: p.alt, stock: true, landscape: p.id, ...homeCuts(`landscape:${p.id}`) });
  const [org] = await query(`SELECT home_photo, org_kind FROM orgs WHERE id=?`, [orgId]);
  const chosen = String((org && org.home_photo) || "");
  const stock = await stockPhotoFor(orgId, base);
  const withFallback = p => (p.url === stock.url ? p : { ...p, fallback: stock.url });
  if (chosen.startsWith("media:")) {
    const mine = (await require("../shared/publicFacts").libraryPhotos(orgId, 500)).find(p => p.id === chosen.slice(6));
    if (mine) {
      const [m] = await query(`SELECT home_cuts, width, height FROM media_items WHERE id=? AND org_id=?`, [mine.id, orgId]);
      return withFallback({ url: mine.url, alt: mine.alt || mine.title || "", stock: false, chosen: true, ...mediaCuts(m || {}) });
    }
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
    // PHOTO-1: the tile is the 800 cut made ahead of time, on the app's own address (`url` stays for older screens).
    const PC = require("../shared/photoCuts");
    res.json({ landscapes: L.LANDSCAPES.map(l => ({ id: l.id, alt: l.alt, url: `/landscapes/${l.id}`, tile: ((PC.home(`landscape:${l.id}`) || {}).cuts || {})[800] || null })), current: (await heroPhoto(req.user.orgId, "")) });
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
