// server/billing/oneCheckout.js · FIX-175, FIX-214. ONE ORGANIZATION, ONE CHECKOUT SHE CAN FINISH.
//
// Settings, a close link, an order and a quote each sell her a subscription, and two finished are two subscriptions. So
// every door that sells does the same three things, in this order:
//   turn(orgId, work)   one door at a time for an organization, across every server (an advisory lock, never her row)
//   clearWay(...)       every other page she could still finish is closed. A closed one costs her nothing: her link opens
//                       a fresh one when she presses again
//   …then Stripe is asked what runs, last, because a page finished a second ago is a subscription, and a card declined on
//                       an open page can leave one there that closing the page ends
// A page that only saves a card (mode `setup`) sells nothing and is never closed.
"use strict";
const ORG = require("../orgs/billingOrg");
const { idOf } = require("./stripeDates");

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
// An order replaced after she signed is `revoked`, and its Checkout can still be open. False when another of hers was
// finished and its subscription runs: Stripe can know before Steward is told.
async function closeOthers({ query, stripe }, orgId, linkId) {
  const rows = await query(`SELECT id, stripe_session_id AS session FROM close_links WHERE target_org_id = ? AND status = 'open' AND stripe_session_id IS NOT NULL AND id <> ?
                            UNION ALL SELECT id, stripe_session_id FROM start_links WHERE org_id = ? AND status IN ('signed', 'revoked') AND stripe_session_id IS NOT NULL AND id <> ?`, [orgId, linkId, orgId, linkId]);
  for (const r of rows) if (!(await closed(stripe, r.session))) return false;
  return true;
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
// Both of them, for a door in its turn. Throws when Stripe can't be read: the door then sells nothing.
async function clearWay(d, orgId, customer, { linkId = "", own = null } = {}) {
  return (await closeOthers(d, orgId, linkId)) && (await closePages(d.stripe, customer, { own })).ok;
}
module.exports = { WAIT_MS, turn, closed, closeOthers, closePages, clearWay };
