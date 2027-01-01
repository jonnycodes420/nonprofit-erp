// server/give/takesGifts.js · FLOWS-8 (W-1112-Fundraising-35). A PAGE THAT CAN'T TAKE GIFTS SAYS WHY.
// The giving page editor's read carries whether a gift can be made through the
// page, by the rule its public address uses (crmCommon.orgTakesGifts: Stripe
// connected and an account on file), and the sentence for when it can't.
"use strict";
const { accountLinked, orgLinked } = require("../orgs/mayConnect");   // FIX-254: and a demo takes none

// SAFE-3 item 1: Stripe refused to open a checkout for the org's account (orgs.stripe_refused_at,
// server/give/stripeRefusal.js). For a day after, the public pages say they can't take gifts online
// rather than drawing a form every donor's submit would fail on; then the next gift asks Stripe again.
const REFUSAL_HOLD_MS = 24 * 60 * 60 * 1000;
const refusalHolds = (org, now = Date.now()) => {
  const at = org && org.stripe_refused_at ? new Date(org.stripe_refused_at).getTime() : NaN;
  return Number.isFinite(at) && now - at < REFUSAL_HOLD_MS;
};

// The one rule: an org takes gifts once Stripe is connected and an account is on
// file, and Stripe has not said it can't (SAFE-2's charges_enabled, SAFE-3's refusal).
// crmCommon.orgTakesGifts (the public pages, Fundraising, /donate) is this function.
// A row that didn't select the two Stripe answers is read by the link alone, as before.
const accountTakesGifts = org => accountLinked(org) && org.stripe_charges_enabled !== false && !refusalHolds(org);
const orgTakesGifts = org => orgLinked(org) && accountTakesGifts(org);

const NOT_TAKING = "Connect Stripe to take gifts on this page. Until then its address shows donors a polite \"Not open yet\" page.";

async function takesGiftsPayload({ query }, orgId, surface) {
  if (surface !== "give") return {};
  const [o] = await query("SELECT org_kind, stripe_connected, stripe_account_id, stripe_charges_enabled, stripe_refused_at FROM orgs WHERE id=?", [orgId]);
  // SAFE-2 item 1: and Stripe has not said it can't charge (orgs.stripe_charges_enabled, server/give/pageLive.js).
  const yes = orgTakesGifts(o);
  return { takesGifts: yes, notTakingWhy: yes ? null : NOT_TAKING };
}

// orgLinked: the link alone, for the code that ASKS Stripe again (pageLive.canTakeGiftsNow).
// accountTakesGifts: what the Stripe card says of the connection itself, which a demo may have from before (stripeCard.js).
module.exports = { orgTakesGifts, orgLinked, accountTakesGifts, takesGiftsPayload, refusalHolds, REFUSAL_HOLD_MS, NOT_TAKING };
