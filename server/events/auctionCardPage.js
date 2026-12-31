// server/events/auctionCardPage.js · FIX-231. THE CARD PAGE STRIPE HOLDS FOR A WON ITEM: WHO IT IS FOR, AND WHAT BECAME OF IT.
//
// An item has one page at a time (server/give/checkout.js opens it). Two doors ask about it before they go on, a check being
// recorded and a new page being opened, and both ask here.
//
//   read(stripe, { sessionId, account, bidId })
//     "none"     nobody is paying on it: it was open and is closed now, it ran out, the bank refused the payment, or it was
//                opened by somebody who isn't the winner any more (their payment is flagged for a refund, auctionPaid.js claim)
//     "paid"     this winner paid, and the gift is on its way
//     "clearing" this winner paid from a bank account and the bank hasn't answered. The page is finished days before the money is.
//   It throws when Stripe can't be read or says something it doesn't know: the caller then does nothing.
//
// It also keeps what Core must ask before a winner is taken off an item or put back (server/core/ownRules.js).
"use strict";
const { query } = require("../db/query");
const ITEM = require("../core/itemPaid");

const REFUSED = new Set(["requires_payment_method", "canceled"]);   // what Stripe leaves a payment as when the bank says no
async function read(stripe, { sessionId, account, bidId }) {
  if (!sessionId || !account) return "none";
  const acct = { stripeAccount: account };
  let s;
  try { s = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] }, acct); }
  catch (e) { if (e && e.code === "resource_missing") return "none"; throw e; }   // an answer: this account has no such page
  if (s.status === "expired") return "none";
  if (s.status === "open") { await stripe.checkout.sessions.expire(sessionId, {}, acct); return "none"; }
  if (s.status !== "complete") throw new Error(`a card page that is ${s.status}`);
  const forBid = s.metadata && s.metadata.auction_bid_id;
  if (forBid && forBid !== bidId) return "none";
  if (s.payment_status === "paid" || s.payment_status === "no_payment_required") return "paid";
  const pi = s.payment_intent;
  if (!pi || !pi.status) throw new Error("a finished card page with no payment to read");
  return pi.status === "succeeded" ? "paid" : REFUSED.has(pi.status) ? "none" : "clearing";
}

// A winner is taken off, or put back, on the item itself: asked again inside that change, with the item held, because a check
// or a card can have paid for it since the box was opened. Their open page is closed, so they aren't charged for an item that
// isn't theirs. Not waited for: a page that is closed though the change then fails is only opened again.
function rules(stripe) {
  require("../core/ownRules").register("auction_items", {
    async leaving(q, { orgId, row, mode }) {
      if (mode !== "unassign") return null;
      const [it] = await q("SELECT checkout_session_id FROM auction_items WHERE id = ? AND org_id = ? FOR UPDATE", [row.id, orgId]);
      if (await ITEM.itemPaid(q, orgId, row.id)) return { refuse: "This item was just paid for, so its winner stays. Reload the page to see the payment." };
      closeSoon(stripe, orgId, { id: row.id, ...it });
      return null;
    },
    // Only the Undo of "Remove winner": the bids before it win again, so whoever was recorded since may not be the winner any
    // more, and a card page they have open is closed too.
    async mayMove(row, admin, { back = false } = {}) {
      if (!back || !row || !row.unassigned_at || row.retired_at) return null;
      if (await ITEM.itemPaid(query, row.org_id, row.id)) return "The winner recorded since has paid for this item, so the earlier one can't be put back.";
      closeSoon(stripe, row.org_id, row);
      return null;
    },
  });
}
function closeSoon(stripe, orgId, item) {
  if (stripe && item.checkout_session_id) closeOpen(stripe, orgId, item.checkout_session_id).catch(e => console.error(`[auction] could not close the card page of a winner taken off ${item.id}:`, e.message));
}
async function closeOpen(stripe, orgId, sessionId) {
  const { org } = await require("../core/orgRow").orgRow(query, orgId), acct = { stripeAccount: org.stripe_account_id };
  if (org.stripe_account_id && (await stripe.checkout.sessions.retrieve(sessionId, {}, acct)).status === "open") await stripe.checkout.sessions.expire(sessionId, {}, acct);
}

module.exports = { read, rules };
