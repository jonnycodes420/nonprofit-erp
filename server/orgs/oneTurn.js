// server/orgs/oneTurn.js · FIX-214. ONE DOOR AT A TIME FOR AN ORGANIZATION, AND ITS OPEN SIGNUP PAGES IN STRIPE.
//
// What server/billing/oneCheckout.js is made of, for a door in Core too (Settings' signup and Cancel). It asks Stripe and
// takes a lock; it reads no table.
"use strict";
const ORG = require("./billingOrg");
const { idOf } = require("../billing/stripeDates");

const WAIT_MS = 15000;
// What `work` answers, or { busy: true } when somebody else's turn didn't end in time. Then nothing was asked or changed.
async function turn(orgId, work) {
  const leave = await require("../shared/lockKeeper").take(`steward-signup:${orgId}`, { waitMs: WAIT_MS });
  if (!leave) return { busy: true };
  try { return await work(); } finally { leave(); }
}

// Closed, or it leads to no subscription that runs. False when it was finished and its subscription runs.
async function closed(stripe, session) {
  let s;
  try { s = await stripe.checkout.sessions.retrieve(session, {}, ORG.ASK); }
  catch (e) { if (e && e.code === "resource_missing") return true; throw e; }
  if (s.status === "open") {
    try { await stripe.checkout.sessions.expire(s.id, {}, ORG.ASK); }
    catch (e) {   // she may have finished it a second ago: Stripe's word now, not a second earlier
      s = await stripe.checkout.sessions.retrieve(session, {}, ORG.ASK);
      if (s.status === "open") throw e;
    }
  }
  if (s.status !== "complete" || !s.subscription) return true;
  const now = await ORG.subscriptionNow(stripe, { stripe_subscription_id: idOf(s.subscription) });
  if (now.state === "unread") throw new Error(`Stripe couldn't be asked whether ${idOf(s.subscription)} is running`);
  return now.state !== "running";
}
// FIX-214: every page that sells a subscription, open on her Stripe customer. Settings' own is in no table, so Stripe is
// the one that knows it. `own` is the door's own page, which it deals with itself; `keep` picks one that may stay.
//   { ok, kept }   ok is false when one of them was finished and its subscription runs
async function closePages(stripe, customer, { own = null, keep = () => false } = {}) {
  if (!customer) return { ok: true, kept: null };
  const open = [];
  try {
    for (let after = null; ;) {
      const r = await stripe.checkout.sessions.list({ customer, status: "open", limit: 100, ...(after ? { starting_after: after } : {}) }, ORG.ASK);
      open.push(...r.data.filter(s => s.mode === "subscription" && s.id !== own));
      if (!r.has_more || !r.data.length) break;
      after = r.data[r.data.length - 1].id;
    }
  } catch (e) {   // a customer deleted in Stripe has no page; one of the other mode isn't gone
    if (!e || e.code !== "resource_missing" || /exists in live mode/i.test(e.message || "")) throw e;
  }
  const kept = open.find(keep) || null;
  for (const s of open) if (s !== kept && !(await closed(stripe, s.id))) return { ok: false, kept: null };
  return { ok: true, kept };
}
module.exports = { WAIT_MS, turn, closed, closePages };
