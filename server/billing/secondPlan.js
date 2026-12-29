// server/billing/secondPlan.js · FIX-214. TELL JONATHAN THAT AN ORGANIZATION HAS TWO STEWARD SUBSCRIPTIONS.
//
// One email to his own alert address, at most once an hour for an organization (opsAlert). Nobody at the organization is
// written to, and nothing is canceled, refunded or changed, here or in Stripe: which one to keep is a person's decision.
"use strict";
const ORG = require("../orgs/billingOrg");

const NEXT = "Next charges, in the admin console (/admin), lists each one by the organization's name.";
// true only when the email was handed over just now, so "has been told" is never said of one that wasn't.
async function tell({ query, opsAlert }, orgId, body, kind = "second_plan") {
  if (!opsAlert) return false;
  try {
    const org = await ORG.orgById(query, orgId);
    const r = await opsAlert(`${kind}:${orgId}`, `Two Steward subscriptions for ${(org && org.name) || orgId}`, `${body}\n\n${NEXT}`);
    return !!(r && r.sent);
  } catch (e) { console.error(`[billing] the alert about ${orgId}'s second subscription wasn't sent:`, e && e.message); return false; }
}
const running = n => `Stripe is running ${n} subscriptions for this organization, so it can be charged more than once. Nothing was changed, in Stripe or in Steward. Ask them which to keep, then cancel the other in Stripe.`;

// The webhook's: counted in Stripe first. Never throws, so what the webhook came to save is saved either way.
async function check({ query, stripe, opsAlert }, orgId, { atLeast = 0, body = null } = {}) {
  try {
    if (body) return await tell({ query, opsAlert }, orgId, body);
    const org = await ORG.orgById(query, orgId);
    if (!org || !stripe || !opsAlert) return false;
    // Both of her customers: a test key only ever sees the test one, and a live key the live one.
    const all = await ORG.runsFor(stripe, org, [org.stripe_customer_id, org.stripe_customer_id_test]), n = Math.max(ORG.charging(all.subs).length, atLeast);
    return n > 1 ? await tell({ query, opsAlert }, orgId, running(n)) : false;
  } catch (e) { console.error(`[billing] ${orgId} couldn't be checked for a second subscription:`, e && e.message); return false; }
}
// The one on file is set to stop and another was finished meanwhile: one charge, on a subscription Steward isn't holding.
const AFTER_STOP = "Somebody finished a new signup while the subscription Steward holds is set to stop. Both are in Stripe, and Steward isn't holding the new one, so its charges wouldn't keep the account open. Nothing was changed. Once the old one has stopped, pick this organization's plan again in Organizations and Steward will hold the new one.";
module.exports = { tell, check, running, AFTER_STOP };
