// server/give/lookPayload.js · DONOR-1. WHAT A GIVING PAGE'S LOOK NEEDS, ON ITS PAYLOAD.
//
// givingPagePublicPayload (server/shared/givingPagePayload.js) calls this once,
// so the live page, the editor's preview and every template thumbnail are
// handed the same look: its key, its tokens after the org's colours and the
// contrast check, the truth of every line (shared/lookTruth.js pageTruth), the
// page's own words and photos, and the org's mark.
//
// Never a stock photo: a page whose cover is one of Steward's stock photos
// shows a calm gradient in a look instead (Brand and photos' rule), and the
// look's photos are the org's own library only.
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
  const key = L.normalizeLook(design && design.look);
  const brand = L.brandColours(org);
  const { tokens, adjusted } = L.resolveLookTokens(key, brand);
  const linked = !!page.campaignId;
  const raised = linked && page.campaignRaised != null ? page.campaignRaised : page.raisedAmount;
  const goal = linked ? page.campaignGoal : page.goalAmount;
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
  const coverIsStock = !!(page.cover && page.cover.stock === true);
  const photos = (design && Array.isArray(design.photos)) ? design.photos : [];
  // The hero: the page's own cover unless it is stock, else the first of the
  // page's photos, else nothing (the look draws its gradient).
  const hero = page.cover && !coverIsStock ? { url: page.cover.url, alt: page.cover.alt || "", fx: page.cover.fx ?? 0.5, fy: page.cover.fy ?? 0.5 }
    : (photos[0] || null);
  const rest = hero && photos[0] && hero.url === photos[0].url ? photos.slice(1) : photos;
  return {
    key,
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
    // The org's four colours as set, so Templates can draw every look from one payload.
    brand,
  };
}

module.exports = { lookPayload };
