// server/finance/unrecordedCharges.js · FIX-86 item 4. A CHARGE THAT ISN'T A GIFT YET IS SAID WHERE SHE WORKS.
//
// Fleet (23 Dec): one $25 charge from Dec 21 was no gift in Steward, and only the public status page said so. The hourly
// check (server/boot/helpers-6.js reconcileStripeVsGifts) now also keeps each one for the organization whose Stripe
// account it is on, and Finance shows it: the amount, the day, "Record it" or "Not a gift".
//
//   GET  /finance/unrecorded-charges                  this organization's, still open. Reads only, and never asks Stripe.
//   POST /finance/unrecorded-charges/:id/record       { donorId?, sameAs?, second? }
//   POST /finance/unrecorded-charges/:id/not-a-gift
//
// Every read and write names the signed-in person's own org, and the charge is read again from that org's own Stripe
// account before a cent is written, so no one is ever shown, or records, another organization's charge. A gift is
// written by recordGift, keyed by the payment, so Stripe's late webhook can't write a second. One that looks like a gift
// already here asks first, by the rule every door asks (server/connections/sameGift.js).
"use strict";
const express = require("express");
const STORE = require("../core/unrecordedCharges");
const money = require("../money/cents");
const SAME = require("../connections/sameGift");
const { atTheGate } = require("../connections/giftGate");   // FIX-139
const { campaignNow } = require("../shared/followMerges");
const { formatCivil } = require("../../shared/numbers/orgTime");
const routers = { r0: express.Router() };

const SENTENCE = "Money that reached your Stripe account and is no gift here. It is in no total until you record it.";

function mount(ctx) {
  const { requireAuth, checkWriteAccess, wrap, query, run, actor, recordGift } = ctx;
  const load = req => STORE.one(query, req.user.orgId, req.params.id);
  const answered = (row, status, who, giftId) => STORE.answered(run, row, status, who, giftId);
  const done = { error: "already_answered", sentence: "Somebody already answered this one. Reload to see." };

  routers.r0.get("/finance/unrecorded-charges", requireAuth, wrap(async (req, res) => {
    const rows = await STORE.open(query, req.user.orgId);
    res.json({ sentence: SENTENCE, charges: rows.map(r => ({ id: r.id, cents: r.cents, date: r.charged_on, payer: r.payer_name || r.payer_email || null,
      donorId: r.donor_id || null, donorName: r.donor_id ? r.donor_name : null, canCreate: !r.donor_id && !!(r.payer_name && r.payer_email) })) });
  }));

  routers.r0.post("/finance/unrecorded-charges/:id/not-a-gift", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const row = await load(req);
    if (!row) return res.status(404).json({ error: "not_found", sentence: "That charge is not on your list." });
    if (row.status !== "open") return res.status(409).json(done);
    await answered(row, "not_a_gift", actor(req));
    if (req.audit) req.audit.summary(`Said the ${money.formatCents(row.cents)} Stripe charge of ${formatCivil(row.charged_on)} isn't a gift`, { count: 1 });
    res.json({ ok: true, sentence: `The ${money.formatCents(row.cents)} charge isn't a gift. It is off this list, and in no total.` });
  }));

  routers.r0.post("/finance/unrecorded-charges/:id/record", requireAuth, checkWriteAccess, wrap(atTheGate(async (req, res, atGate) => {
    const row = await load(req), orgId = req.user.orgId, b = req.body || {};
    if (!row) return res.status(404).json({ error: "not_found", sentence: "That charge is not on your list." });
    if (row.status !== "open") return res.status(409).json(done);
    if (!ctx.stripe || !row.stripe_account_id) return res.status(409).json({ error: "not_connected", sentence: "Stripe isn't connected, so Steward can't read that charge. Connect it again first." });
    let ch;
    try { ch = await ctx.stripe.charges.retrieve(row.charge_id, {}, { stripeAccount: row.stripe_account_id }); }
    catch { return res.status(503).json({ error: "stripe_unavailable", sentence: "Stripe did not answer, so nothing was recorded. Try again in a minute." }); }
    const cents = (Number.isInteger(ch.amount) ? ch.amount : 0) - (ch.amount_refunded || 0);
    if (ch.status !== "succeeded" || ch.payment_intent !== row.payment_intent || cents <= 0) {
      if (ch.status === "succeeded" && cents <= 0) await STORE.givenBack(run, orgId, row.payment_intent);
      return res.status(409).json({ error: "no_money", sentence: "Stripe says that charge was given back, so there is nothing to record." });
    }
    const who = actor(req);
    const byId = id => STORE.personById(query, orgId, id);
    let d = b.donorId ? await byId(b.donorId) : await STORE.payerOnFile(query, orgId, row.id);
    if (!d && (b.donorId || !(row.payer_email && row.payer_name))) return res.status(400).json({ error: "pick_person", sentence: "Pick the person this gift came from." });
    const amt = money.formatCents(cents);
    const campaignId = await campaignNow(query, orgId, ch.metadata && ch.metadata.campaign_id);   // FIX-323: a campaign's own link says which
    await atGate.enter(orgId, cents);   // FIX-139: Stripe has been read; from here to the save is one turn
    if (b.second !== true) {
      const g = (await SAME.findSameGifts(query, orgId, [{ donorId: d ? d.id : "", donorEmail: row.payer_email || "", donorName: d ? d.name : row.payer_name || "", amountCents: cents, occurredAt: row.charged_on }], { arrived: "notStripe" })).get(0);
      if (g && b.sameAs === g.id) {
        const put = await require("../connections/stripeSameGift").attach({ orgId, giftId: g.id, paymentId: row.payment_intent, campaignId, fee: 0, feeSource: null });
        atGate.leave();
        if (!put.gift) return res.status(409).json({ error: "already_a_gift", sentence: "That gift is already matched to another payment. Reload to see." });
        await answered(row, "recorded", who, g.id);
        await require("../effects/afterChange").afterChange(orgId, [put.gift.donor_id], { door: "unrecorded_charge" });
        return res.json({ ok: true, giftId: g.id, sentence: `The ${amt} charge is on the gift you already had. No second gift was written.` });
      }
      if (g) return res.status(409).json({ error: "already_on_file", giftId: g.id, sentence: SAME.formSentence(cents, g, row.charged_on, d ? d.id : null) });
    }
    if (!d) d = await require("../give/declinedGift").personFor(orgId, row.payer_email, row.payer_name, who).then(p => byId(p.id));
    const w = await recordGift({ orgId, donorId: d.id, amount: cents / 100, date: row.charged_on, campaignId, type: "cash", paymentMethod: "Card", notes: "Recorded from a Stripe charge that had no gift",
      stripePaymentId: row.payment_intent, conflict: "stripe", defaultFund: false, actorId: who.id, actorName: who.name, door: "unrecorded_charge", source: "stripe",
      ledgerDescription: "Online gift via Stripe", ledgerSource: "online", onSaved: atGate.leave });
    atGate.leave();
    const giftId = w && !w.duplicate && w.gift && w.gift.id;
    if (!giftId) return res.status(409).json({ error: "already_a_gift", sentence: "This charge became a gift a moment ago. Reload to see whose." });
    await answered(row, "recorded", who, giftId);
    require("./payoutMatch").forgetOrg(orgId);
    res.status(201).json({ ok: true, giftId, donorId: w.donorId || d.id, sentence: `Recorded the ${amt} charge as a gift from ${d.name}, dated ${formatCivil(row.charged_on)}.` });
  })));
}

module.exports = { routers, mount };
