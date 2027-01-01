// server/give/pageLive.js · SAFE-2 item 1. A NEW GIVING PAGE CAN'T TAKE A CARD UNTIL SOMEONE PUBLISHES IT.
//
// A new giving page is born a Draft (status 'draft'). Publishing it (status 'active')
// is its own step, and it is refused, in one sentence, while Stripe can't take a
// gift for the org. "Can take a gift" is Stripe's own answer (charges_enabled),
// asked at the moment of publishing: `orgs.stripe_connected` is set when the
// onboarding LINK is made (routes/webhooks.js /stripe/connect), before anyone has
// finished onboarding, so on its own it said yes to an unfinished setup.
//
// Stripe's answer is kept on the org (orgs.stripe_charges_enabled) each time it is
// asked, so the public form can stop claiming "Secure payment through Stripe" for
// an org Stripe has said no to, without asking Stripe on every page view.
"use strict";
const { orgTakesGifts, orgLinked } = require("./takesGifts");

const NOT_LIVE_SENTENCE = "Finish Stripe setup in Connections first. Until then this page can't take a gift.";
const DRAFT_PUBLIC_SENTENCE = "This page isn't live yet.";
// The status a new giving page is born with. Existing pages are not changed.
const NEW_PAGE_STATUS = "draft";

// Ask Stripe, keep the answer. Returns true / false when Stripe answered, null when
// it could not be asked (no key, unreachable): the caller then falls back to the flag.
async function askStripe({ query, run, stripeChargesEnabled }, orgId, { timeoutMs = 8000 } = {}) {
  const [o] = await query("SELECT stripe_connected, stripe_account_id FROM orgs WHERE id = ?", [orgId]);
  if (!o || !o.stripe_account_id || typeof stripeChargesEnabled !== "function") return null;
  const chk = await Promise.race([
    stripeChargesEnabled(o.stripe_account_id).catch(() => ({ definitive: false })),
    new Promise(r => setTimeout(() => r({ definitive: false }), timeoutMs)),
  ]);
  if (!chk || !chk.definitive) return null;
  await run("UPDATE orgs SET stripe_charges_enabled = ?, stripe_charges_checked_at = NOW() WHERE id = ?", [chk.ok === true, orgId]);
  return chk.ok === true;
}

// Whether the org can take a gift right now, asking Stripe first.
async function canTakeGiftsNow(ctx, orgId) {
  const [o] = await ctx.query("SELECT org_kind, stripe_connected, stripe_account_id, stripe_charges_enabled FROM orgs WHERE id = ?", [orgId]);
  if (!orgLinked(o)) return false;   // SAFE-3: the link, then Stripe is asked (a stored "no" is asked again)
  const asked = await askStripe(ctx, orgId);
  if (asked !== null) return asked;
  return o.stripe_charges_enabled !== false;   // Stripe unreachable: the last answer, else the link
}

// The public form's "Secure payment through Stripe" fact: connected, and Stripe has
// not said no. Reads only the org row the page already loaded.
const claimsStripe = org => orgTakesGifts(org) && org.stripe_charges_enabled !== false;

// The refusal a publish answers with, or null when it may go ahead.
async function publishRefusal(ctx, orgId) {
  return (await canTakeGiftsNow(ctx, orgId)) ? null : { error: "stripe_not_ready", sentence: NOT_LIVE_SENTENCE, message: NOT_LIVE_SENTENCE };
}

// HONEST-10 item 3 (fleet: "Fundraising overview says 'Live giving pages 1' while 2 pages are live"). One rule for "live",
// read by the overview's tile and drawn as each card's Live badge: a giving page (not a volunteer or membership page),
// published (status 'active': a Draft is not live and an archived page answers "This form is closed"), for an org that
// can take a gift. The list drew Live on every page that was not a Draft, so an archived page read as live.
const LIVE_SENTENCE = "Giving pages that are published and can take a gift now. Drafts, archived pages, volunteer and membership pages and your donation form are not counted.";
const FORM_LINE = "Your main donation form is live, and isn't counted here.";   // said only for an org that can take a gift: that form has no draft
const isLivePage = (page, org) => !!page && (page.page_kind || "give") === "give" && page.status === "active" && orgTakesGifts(org);

module.exports = { LIVE_SENTENCE, FORM_LINE, isLivePage, NOT_LIVE_SENTENCE, DRAFT_PUBLIC_SENTENCE, NEW_PAGE_STATUS, askStripe, canTakeGiftsNow, claimsStripe, publishRefusal };

// The same fact on a public read. A GET writes nothing (CLAUDE.md), so when the org
// has a link but Stripe was never asked, Stripe is asked briefly and its answer is
// kept in this process for ten minutes, not on the row. A page that was live before
// SAFE-2 so stops claiming Stripe for an unfinished setup on its first view.
const SEEN = new Map();   // orgId -> { ok, at }
const SEEN_MS = 10 * 60 * 1000;
async function claimsStripeNow(ctx, org) {
  if (!orgTakesGifts(org)) return false;
  if (org.stripe_charges_enabled === true || org.stripe_charges_enabled === false) return org.stripe_charges_enabled;
  const hit = SEEN.get(org.id);
  if (hit && Date.now() - hit.at < SEEN_MS) return hit.ok;
  if (typeof ctx.stripeChargesEnabled !== "function") return true;
  const chk = await Promise.race([
    ctx.stripeChargesEnabled(org.stripe_account_id).catch(() => ({ definitive: false })),
    new Promise(r => setTimeout(() => r({ definitive: false }), 3000)),
  ]);
  if (!chk || !chk.definitive) return true;   // Stripe unreachable: the link decides, as before
  SEEN.set(org.id, { ok: chk.ok === true, at: Date.now() });
  return chk.ok === true;
}
module.exports.claimsStripeNow = claimsStripeNow;

// DONOR-1: what else a public page may claim. The tax line and the EIN only when
// YEAREND-2's gate holds (the legal name, a real EIN and the receipt address), said
// once in shared/lookTruth.js taxReady. Both payloads that carry a page's facts
// (server/shared/givingPagePayload.js, server/org/publicPages.js) ask here.
async function claimsTax(org) {
  const { taxReady } = await import("../../shared/lookTruth.js");
  const { publicEin } = await import("../../shared/placeholderCopy.js");
  return taxReady({ legalName: org && org.legal_name, ein: publicEin(org && org.ein), receiptAddress: org && org.receipt_address });
}
module.exports.claimsTax = claimsTax;
