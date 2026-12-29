// server/billing/oneCheckout.js · FIX-175. ONE ORGANIZATION, ONE CHECKOUT SHE CAN FINISH.
//
// A close link and an order can both be open for the same organization, and each opens its own Stripe Checkout. Two
// finished ones are two subscriptions. So before one is opened, the others of hers are closed. A closed Checkout costs
// her nothing: her link opens a fresh one when she presses again, unless she has a plan by then.
"use strict";
const ORG = require("../orgs/billingOrg");
const { idOf } = require("./stripeDates");

// Closed, or it leads to no subscription that runs. False when it was finished and its subscription runs.
async function closed(stripe, session) {
  let s;
  try { s = await stripe.checkout.sessions.retrieve(session); }
  catch (e) { if (e && e.code === "resource_missing") return true; throw e; }
  if (s.status === "open") await stripe.checkout.sessions.expire(s.id);
  if (s.status !== "complete" || !s.subscription) return true;
  const now = await ORG.subscriptionNow(stripe, { stripe_subscription_id: idOf(s.subscription) });
  if (now.state === "unread") throw new Error(`Stripe couldn't be asked whether ${idOf(s.subscription)} is running`);
  return now.state !== "running";
}
// An order replaced after she signed is `revoked`, and its Checkout can still be open. False when another of hers was
// finished and its subscription runs: Stripe can know before Steward is told.
async function closeOthers({ query, stripe }, orgId, linkId) {
  const rows = await query(`SELECT id, stripe_session_id AS session FROM close_links WHERE target_org_id = ? AND status = 'open' AND stripe_session_id IS NOT NULL AND id <> ?
                            UNION ALL SELECT id, stripe_session_id FROM start_links WHERE org_id = ? AND status IN ('signed', 'revoked') AND stripe_session_id IS NOT NULL AND id <> ?`, [orgId, linkId, orgId, linkId]);
  for (const r of rows) if (!(await closed(stripe, r.session))) return false;
  return true;
}
module.exports = { closeOthers, closed };
