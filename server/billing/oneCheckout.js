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
const { WAIT_MS, turn, closed, closePages } = require("../orgs/oneTurn");

// An order replaced after she signed is `revoked`, and its Checkout can still be open. False when another of hers was
// finished and its subscription runs: Stripe can know before Steward is told.
async function closeOthers({ query, stripe }, orgId, linkId) {
  const rows = await query(`SELECT id, stripe_session_id AS session FROM close_links WHERE target_org_id = ? AND status = 'open' AND stripe_session_id IS NOT NULL AND id <> ?
                            UNION ALL SELECT id, stripe_session_id FROM start_links WHERE org_id = ? AND status IN ('signed', 'revoked') AND stripe_session_id IS NOT NULL AND id <> ?`, [orgId, linkId, orgId, linkId]);
  for (const r of rows) if (!(await closed(stripe, r.session))) return false;
  return true;
}
// Both of them, for a door in its turn. Throws when Stripe can't be read: the door then sells nothing.
async function clearWay(d, orgId, customer, { linkId = "", own = null } = {}) {
  return (await closeOthers(d, orgId, linkId)) && (await closePages(d.stripe, customer, { own })).ok;
}
module.exports = { WAIT_MS, turn, closed, closeOthers, closePages, clearWay };
