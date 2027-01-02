// server/finance/payoutMatch.js · HONEST-11 item 4 (fleet: "The $10 'Not a gift on file' line in the $115.31 Dec 9
// payout is plain text with no match control while the other three lines link to donors").
//
// A payout line is "not a gift on file" when the charge's payment intent is on no gift of the org's: the gift was
// removed by hand, or the charge never became one. The line now carries its step: Record it as a gift, from a person
// she picks, through the one gift path (recordGift), carrying the charge's payment intent so the line links from then
// on and the webhook can never write it twice.
//   POST /finance/payout-lines/record   { line, donorId }   the charge is read from Stripe, never from the request
// What Stripe says is the amount and the day: the charge's gross and its own date, in the org's zone. A line that is
// not a charge, has no payment intent, or is already a gift is refused in words.
"use strict";
const express = require("express");
const routers = { r0: express.Router() };

let CACHE = null;   // the payout-lines cache (ledger.js), told to forget an org's payouts when a line becomes a gift
function useCache(map) { CACHE = map; }
function forgetOrg(orgId) { if (CACHE) for (const k of [...CACHE.keys()]) if (k.startsWith(orgId + ":")) CACHE.delete(k); }

function mount(ctx) {
  const { requireAuth, checkWriteAccess, wrap, query, actor, orgToday, orgTz, payoutReconcile, recordGift } = ctx;
  routers.r0.post("/finance/payout-lines/record", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const { orgId } = req.user;
    const line = String((req.body && req.body.line) || "");
    const donorId = String((req.body && req.body.donorId) || "");
    if (!/^txn_[A-Za-z0-9_]{3,64}$/.test(line)) return res.status(404).json({ error: "Line not found" });
    const [d] = donorId ? await query("SELECT id, name FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL", [donorId, orgId]) : [];
    if (!d) return res.status(400).json({ error: "pick_person", sentence: "Pick the person this gift came from." });
    const [org] = await query("SELECT stripe_account_id FROM orgs WHERE id = ?", [orgId]);
    const stripe = ctx.stripe;
    if (!org || !org.stripe_account_id || !stripe) return res.status(404).json({ error: "Line not found" });
    let bt;
    try { bt = await stripe.balanceTransactions.retrieve(line, { expand: ["source"] }, { stripeAccount: org.stripe_account_id }); }
    catch (e) {
      if (e && (e.statusCode === 404 || e.code === "resource_missing")) return res.status(404).json({ error: "Line not found" });
      return res.status(503).json({ error: "stripe_unavailable", sentence: "Stripe did not answer, so nothing was recorded. Try again in a minute." });
    }
    const PR = await payoutReconcile();
    const pi = PR.paymentIntentOf(bt);
    const cents = Number.isInteger(bt.amount) ? bt.amount : 0;   // Stripe sends whole cents
    if (PR.kindOf(bt.type) !== "charge" || !pi || cents <= 0)
      return res.status(409).json({ error: "not_a_charge", sentence: "Only a charge with its payment on Stripe can be recorded as a gift. This line is not one." });
    const [had] = await query("SELECT id, donor_id FROM gifts WHERE org_id = ? AND stripe_payment_id = ?", [orgId, pi]);
    if (had) { forgetOrg(orgId); return res.status(409).json({ error: "already_a_gift", giftId: had.id, donorId: had.donor_id, sentence: "This charge is already a gift on file. Reload the payout to see whose." }); }
    const tz = await orgTz(orgId);
    const date = orgToday(tz, bt.created ? new Date(Number(bt.created) * 1000) : new Date());   // ORG_TZ_SEAM_OK: the charge's own day, in the org's zone
    const who = actor(req);
    const written = await recordGift({ orgId, donorId: d.id, amount: cents / 100, date, type: "cash", paymentMethod: "Card",
      notes: "Recorded from a Stripe payout line", stripePaymentId: pi, conflict: "stripe", defaultFund: false,
      actorId: who.id, actorName: who.name, door: "payout_line", source: "stripe",
      ledgerDescription: "Online gift via Stripe", ledgerSource: "online" });
    forgetOrg(orgId);
    const giftId = written && written.gift && written.gift.id;
    if (!giftId) return res.status(409).json({ error: "already_a_gift", sentence: "This charge became a gift a moment ago. Reload the payout to see whose." });
    const amt = "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    res.json({ giftId, donorId: written.donorId || d.id, sentence: `Recorded the ${amt} charge as a gift from ${d.name}, dated ${date}.` });
  }));
}

module.exports = { routers, mount, useCache, forgetOrg };
