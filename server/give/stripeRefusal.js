// server/give/stripeRefusal.js · SAFE-3 item 1. A GIVING PAGE THAT CAN'T TAKE A GIFT SAYS SO, BEFORE
// THE DONOR TYPES A CARD.
//
// Fleet (3 to 4 Dec): "/give/org-stagewalk renders a complete form, but every submit shows
// 'Redirecting to Stripe...' and then a bare 'Internal server error'. Seven attempts." Stripe had
// refused Checkout ("In order to use Checkout, you must set an account or business name") on an
// account whose setup wasn't finished, and SAFE-2 had already stored Stripe's "can't charge"
// (orgs.stripe_charges_enabled = false), but the public page's gate read only the link.
//
// Three rules, one file:
//   1. The public pages answer with notTakingBody when the org is linked to Stripe but Stripe can't
//      take a gift (takesGifts.orgTakesGifts): "This page can't take gifts online right now", the
//      org's contact line, and no form. A page published before SAFE-2 is read the same way.
//   2. /donate never answers 500 for Stripe. A refusal is a plain sentence for the donor (DONOR) and
//      is kept on the org (recordRefusal: Stripe's own words and when) for the Connections card;
//      for a day the pages say they can't take gifts. The next checkout Stripe opens clears it.
//   3. The started gift is recorded before Stripe is called (routes/give.js donateHandler), so
//      "Started, not finished" counts the donor whose gift Stripe refused.
"use strict";

const HEADING = "This page can't take gifts online right now";
const DONOR = "This organization can't take gifts online right now, so nothing was charged.";

// The org's contact line, from what the org itself published: the giving page's contact email
// (portal_settings.contact_email, read as give_contact), else its website, else its name alone.
// `lead` is what she would be writing for.
function contactLine(org, lead = "To give another way") {
  const name = String((org && (org.display_name || org.name)) || "").trim() || "the organization";
  const email = String((org && org.give_contact) || "").trim();
  const site = String((org && org.website) || "").trim();
  if (email) return `${lead}, write to ${name} at ${email}.`;
  if (site) return `${lead}, contact ${name} through ${site}.`;
  return `${lead}, contact ${name} directly.`;
}

// The org as contactLine reads it, and whether its receipts are on.
const orgToAsk = async (query, orgId) => (await query(`SELECT o.id, o.name, o.website, o.receipts_enabled, ps.display_name, ps.contact_email AS give_contact
                             FROM orgs o LEFT JOIN portal_settings ps ON ps.org_id = o.id WHERE o.id = ?`, [orgId]))[0] || null;

// Whether an error came from Stripe answering (a refusal), or from not reaching it at all.
const fromStripe = e => !!(e && (e.raw || /^Stripe/.test(String(e.type || "")) || /^Stripe/.test(String(e.name || ""))));
// FIX-247: no answer, one that broke, or "not now" (Stripe busy, or in trouble itself). None of them is a word about this account,
// so none of them closes its pages.
const noWord = e => fromStripe(e) && (/Connection|APIError|RateLimit/.test(String(e.type || e.name || "")) || [409, 429].includes(e.statusCode) || e.statusCode >= 500);
const refusedByStripe = e => fromStripe(e) && !noWord(e);
// True only of a page Stripe hosts: she wasn't sent to one, so she can't have paid on it. Never said of a saved card.
const UNREACHED = "We couldn't reach our payment company, so nothing was charged. Please try again in a minute.";

// Stripe's own words, kept for the Connections card. Never shown to a donor.
async function recordRefusal(run, orgId, e) {
  const words = String((e && (e.raw && e.raw.message || e.message)) || "Stripe refused to open a checkout.").replace(/\s+/g, " ").trim().slice(0, 300);
  await run("UPDATE orgs SET stripe_refusal = ?, stripe_refused_at = NOW() WHERE id = ?", [words, orgId]);
  return words;
}
async function clearRefusal(run, orgId) {
  await run("UPDATE orgs SET stripe_refusal = NULL, stripe_refused_at = NULL WHERE id = ? AND stripe_refused_at IS NOT NULL", [orgId]);
}

// The donor's answer from /donate: never a 500, never Stripe's words.
async function donorRefusal(query, orgId) {
  const o = await orgToAsk(query, orgId).catch(() => null);
  return { error: `${DONOR} ${contactLine(o || {})}`, code: "stripe_refused", notTaking: true };
}

// /donate's one answer when Stripe can't take this gift: the seat a ticket held goes back; a refusal
// Stripe just gave keeps its words on the org (the Connections card, and the pages close for a day);
// the donor reads a plain sentence and the contact line. 409, never a 500.
async function answerRefusal({ run, query, res, orgId, eventHoldId = null, error = null }) {
  if (eventHoldId) await run("DELETE FROM event_seat_holds WHERE id=?", [eventHoldId]).catch(() => {});
  if (error) {
    if (refusedByStripe(error)) await recordRefusal(run, orgId, error).catch(x => console.error("[donate] could not keep Stripe's refusal:", x.message));
    console.error(`[donate] Stripe ${noWord(error) ? "gave no answer about" : "refused"} a checkout for ${orgId}:`, error.message);
    if (noWord(error)) return res.status(503).json({ error: UNREACHED, code: "stripe_unreached" });
  }
  return res.status(409).json(await donorRefusal(query, orgId));
}

// The public page's answer when the org is linked but Stripe can't take a gift. `brandFull` is
// notOpenBrand.notOpenBrandFull's answer; its heading becomes this one.
function notTakingBody(org, brandFull) {
  const name = String(org.display_name || "").trim() || org.name;
  const out = { notOpen: true, notTaking: true, orgName: name, ...brandFull, error: contactLine(org) };
  out.brand = { ...(brandFull && brandFull.brand), heading: HEADING };
  return out;
}

// The Connections card's notice: Stripe's reason, in Stripe's words, and what donors see meanwhile.
// Also when Stripe's own answer is that the account can't take a payment yet (charges_enabled false).
function cardNotice(org) {
  if (!org || !org.stripe_account_id) return null;
  if (org.stripe_refusal) return `Stripe refused a gift: "${org.stripe_refusal}" Until that is fixed in Stripe, your giving pages say they can't take gifts online.`;
  if (org.stripe_connected && org.stripe_charges_enabled === false)
    return "Stripe says this account can't take payments yet: its setup in Stripe isn't finished. Until it is, your giving pages say they can't take gifts online.";
  return null;
}

module.exports = { HEADING, DONOR, UNREACHED, noWord, contactLine, orgToAsk, fromStripe, refusedByStripe, recordRefusal, clearRefusal, donorRefusal, answerRefusal, notTakingBody, cardNotice };
