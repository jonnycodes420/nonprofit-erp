// server/org/brandUses.js · COMMS-4. THE BRAND, WHERE IT SHOWS.
//
//   GET /org/hero      the photo Home and every hub open with: the org's own (Brand and photos, the newest),
//                      else the real photo Steward picks for its kind of work. Reading only: none is stored.
//   brand-uses         the figure behind "on N pages and emails": each one, by name. The list is the one
//                      Everything you've made shows; Money and Outreach hand theirs over (sourceModules.js).
"use strict";
const express = require("express");
const routers = { r1: express.Router() };

// A hero is wide, so a wide photo of hers comes before a tall one; with none of hers, the first photo of
// the group her mission names (the catalog lists a wide one first), at its full size.
async function heroPhoto(orgId, base) {
  const lib = await require("../shared/publicFacts").libraryPhotos(orgId, 24);
  const own = lib.find(p => Number(p.width) >= Number(p.height) * 1.2) || lib[0];
  if (own) return { url: own.url, alt: own.alt || own.title || "", stock: false };
  const S = await import("../../shared/stockPhotos.js");
  const group = await require("../../routes/stockPhotos").orgGroup(orgId);
  const p = S.STOCK_PHOTOS.find(x => x.group === group) || S.STOCK_PHOTOS[0];
  return { url: `${base}/stock-photos/full/${encodeURIComponent(p.id)}`, alt: p.alt, stock: true };
}

function mount(ctx) {
  const { requireAuth, wrap } = ctx;
  routers.r1.get("/org/hero", requireAuth, wrap(async (req, res) => {
    res.json({ photo: await heroPhoto(req.user.orgId, `${req.protocol}://${req.get("host")}`) });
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

module.exports = { routers, mount, heroPhoto, usesSource };
