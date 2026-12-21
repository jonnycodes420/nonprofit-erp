// server/give/blockPageLook.js · DONOR-2. A MEMBERSHIP OR VOLUNTEER PAGE IN ONE OF THE FOUR LOOKS.
//
// A membership or volunteer page is a giving_pages row, so its look lives where
// a giving page's does: `design.look`, with its words, photos and layers. When
// the look is Evening, Morning, Editorial or Bold, its public read (and the
// editor's preview of its draft) carries `look`, built by the very function a
// giving page's is (server/give/lookPayload.js): the org's colours after the
// contrast check, its mark, its photos (one of Steward's included, FIX-68) and the truth of
// the tax line. Classic (no look) carries nothing, and the page draws exactly
// as it did before.
//
// deps: { query, gpOrgSql } from boot, so no Core file reaches for another
// product's SQL.
"use strict";

// page: { title, design, image_url, image_meta, widgets } (widgets: the page's
// blocks, published or draft). Returns the look. DONOR-4: a page still on Classic
// is drawn in the one form's look (shared/looks.js renderLook); opts.lookAsked is
// Preview's ?look=, opts.base this server's address for the photos that fill in.
async function blockPageLook({ query, gpOrgSql }, orgId, page, opts = {}) {
  const D = await import("../../shared/givingPageDesign.js");
  const L = await import("../../shared/looks.js");
  const raw = page && page.design && typeof page.design === "object" ? page.design : {};
  const design = L.withLook(D.normalizeDesign(raw), raw);
  const [org] = await query(gpOrgSql("o.id = ?"), [orgId]);
  if (!org) return null;
  org.donor_facing_name = String(org.display_name || "").trim() || org.name;
  const PH = await import("../../shared/placeholderCopy.js");
  // A page with no gift form: no bar, no fee, no donor count. Only the mark,
  // the colours, the photos, the words and the tax line apply.
  const pg = { cover: page.image_url ? { url: page.image_url, ...(page.image_meta || {}) } : null, form: null,
    campaignId: null, raisedAmount: 0, goalAmount: 0, showGoal: false, donorCount: 0 };
  const look = await require("./lookPayload").lookPayload(org, pg, design, {
    legalName: org.legal_name || "", ein: PH.publicEin(org.ein), receiptAddress: org.receipt_address || "",
    receiptsEmailed: false, coverFeesEnabled: false, contactEmail: org.give_contact || "", lookAsked: opts.lookAsked || "",
  });
  // The page's own words for the look's hero: the look's words where she wrote
  // them, else the page's hero block (its heading, the line under it, its
  // photo), else the page title. Never a sample sentence. The headline arrives
  // already split (the italic half), so the page needs none of the look code.
  const hero = (Array.isArray(page.widgets) ? page.widgets : []).find(w => w && w.type === "hero" && w.hidden !== true) || {};
  const words = look.words || {};
  const headline = String(words.headline || hero.heading || page.title || "").trim();
  const out = { ...look, layers: design.layers || null, headline, headlineParts: L.splitHeadline(headline),
    lede: String(words.lede || hero.sub || "").trim(),
    hero: look.hero || (typeof hero.image === "string" && hero.image ? { url: hero.image, alt: hero.alt || "", fx: 0.5, fy: 0.5 } : null) };
  // DONOR-4 item 1: no section without its photo (named, never stored, on a GET).
  const need = (out.hero ? 0 : 1) + Math.max(0, 4 - out.photos.length);
  const more = need ? await require("../shared/startPhotos").pickStartPhotos(orgId, page.id || orgId, need, { base: opts.base || "", skip: [out.hero && out.hero.url, ...out.photos.map(p => p.url)] }).catch(() => []) : [];
  if (!out.hero) out.hero = more.shift() || null;
  out.photos = [...out.photos, ...more];
  return out;
}

module.exports = { blockPageLook };
