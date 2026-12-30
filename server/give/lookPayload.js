// server/give/lookPayload.js · DONOR-1. WHAT A GIVING PAGE'S LOOK NEEDS, ON ITS PAYLOAD.
//
// givingPagePublicPayload (server/shared/givingPagePayload.js) calls this once,
// so the live page, the editor's preview and every template thumbnail are
// handed the same look: its key, its tokens after the org's colours and the
// contrast check, the truth of every line (shared/lookTruth.js pageTruth), the
// page's own words and photos, and the org's mark.
//
// FIX-68: the photo chosen in the editor's panel is the photo drawn, one of
// Steward's included. A look used to drop a stock cover for a flat field, so the
// panel showed a photo the canvas, Preview and the live page did not.
//
// Pure apart from the import() of the shared module; the caller hands in rows.
"use strict";

let LK = null;
async function looksMod() { return LK || (LK = await import("../../shared/looks.js")); }
let LT = null;
async function truthMod() { return LT || (LT = await import("../../shared/lookTruth.js")); }

// org: the gpOrgSql row (with the GIVE_THEME_COLS), plus donor_facing_name.
// page: the payload's own givingPage fields, already built.
// design: the normalized design (shared/givingPageDesign.js).
// facts: { legalName, ein (publicEin applied), receiptAddress, receiptsEmailed,
//          coverFeesEnabled, coverFeesStartChecked, feeRate, contactEmail }
async function lookPayload(org, page, design, facts) {
  const L = await looksMod();
  const chosen = L.normalizeLook(design && design.look);
  // DONOR-4 item 5: Preview may ask for any of the four (?look=bold); nothing is saved.
  const key = L.isNewLook(facts.lookAsked) ? facts.lookAsked : L.renderLook(chosen);   // DONOR-4 item 2: Classic is drawn in the one form's look
  const brand = L.brandColours(org);
  // DONOR-4: a page's own accent (its Page theme) outranks the org's, so a page moved onto a look keeps its colour.
  const pageAccent = design && design.theme && /^#[0-9a-f]{6}$/i.test(String(design.theme.accent || "")) ? String(design.theme.accent).toUpperCase() : "";
  if (pageAccent) brand.accent = pageAccent;
  const { tokens, adjusted } = L.resolveLookTokens(key, brand);
  const { raised, goal } = page.progress || { raised: 0, goal: 0 };   // DONOR-4: a page with no gift form (membership, volunteer) has no progress   // FIX-70 item 6: pageProgress.js, the page's one computation
  const truth = (await truthMod()).pageTruth({
    legalName: facts.legalName, ein: facts.ein, receiptAddress: facts.receiptAddress,
    receiptsEmailed: facts.receiptsEmailed === true,
    coverFeesEnabled: facts.coverFeesEnabled === true,
    coverFeesStartChecked: facts.coverFeesStartChecked === true,
    showCoverFee: page.form ? page.form.showCoverFee !== false : true,
    feeRate: facts.feeRate,
    fullGiftLine: org.full_gift_line || "",
    raised, goal, showGoal: page.showGoal !== false,
    donorCount: page.donorCount,
  });
  const photos = (design && Array.isArray(design.photos)) ? design.photos : [];
  // The hero: the page's own cover, else the first of the
  // page's photos, else nothing (the look draws its gradient).
  // DONOR-4: with neither, the org's own header image from Design, before any photo of Steward's.
  const headerImg = typeof org.give_header_image === "string" && /^(\/portal-assets\/|https:\/\/|data:image\/)/.test(org.give_header_image) ? { url: org.give_header_image, alt: "", fx: 0.5, fy: 0.5 } : null;
  // FIX-299: a page with no cover of its own opens on its first Hero block's photo, as its editor says.
  const heroW = (Array.isArray(page.page) ? page.page : []).find(w => w && w.type === "hero" && w.hidden !== true);
  const cover = page.cover || (heroW && typeof heroW.image === "string" && heroW.image ? { ...heroW, url: heroW.image } : null);
  const hero = cover ? { url: cover.url, alt: cover.alt || "", fx: cover.fx ?? 0.5, fy: cover.fy ?? 0.5 }
    : (photos[0] || headerImg || null);
  const rest = hero && photos[0] && hero.url === photos[0].url ? photos.slice(1) : photos;
  return {
    key,
    chosen,
    label: L.LOOKS[key].label,
    tokens,
    adjusted: adjusted.map(a => ({ slot: a.slot, from: a.from, to: a.to, sentence: a.sentence })),
    truth,
    words: (design && design.lookWords) || {},
    hero,
    photos: rest,
    // The mark: the org's logo (and its light version for a dark look), else
    // the org's name as a wordmark in the display serif. Never Steward's.
    mark: {
      name: org.donor_facing_name,
      logo: org.give_logo || null,
      logoLight: org.logo_light_url || null,
      town: L.townOf(org.receipt_address),
    },
    contactEmail: facts.contactEmail || "",
    // DONOR-4 item 1: the org's own mission, the quote band's words when the page has no quote of hers.
    mission: String(org.mission || "").replace(/\s+/g, " ").trim().slice(0, 320),
    // The org's four colours as set, so Templates can draw every look from one payload.
    brand,
  };
}

module.exports = { lookPayload };
