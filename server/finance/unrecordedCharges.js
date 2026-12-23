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
const { newId } = require("../shared/newId");
const money = require("../money/cents");
const SAME = require("../connections/sameGift");
const { formatCivil, orgDayOf } = require("../../shared/numbers/orgTime");
const routers = { r0: express.Router() };

const SYS = { id: "system:stripe-reconcile", name: "Steward (hourly Stripe check)" };
const payerOf = ch => { const b = ch.billing_details || {}, m = ch.metadata || {};
  return { name: String(m.donor_name || b.name || "").trim().slice(0, 200) || null, email: String(m.donor_email || ch.receipt_email || b.email || "").trim().slice(0, 200) || null }; };

// ── THE HOURLY CHECK'S SIDE ─────────────────────────────────────────────────
async function found({ query, run }, orgId, ch, cents) {
  const [o] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
  const p = payerOf(ch);
  await run(`INSERT INTO stripe_unrecorded (id, org_id, payment_intent, charge_id, cents, charged_on, payer_name, payer_email, created_by, created_by_name)
             VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (org_id, payment_intent) DO UPDATE SET cents = EXCLUDED.cents WHERE stripe_unrecorded.status = 'open' AND stripe_unrecorded.cents <> EXCLUDED.cents`,
    [newId("sun"), orgId, ch.payment_intent, ch.id, cents, orgDayOf(new Date(Number(ch.created) * 1000).toISOString(), o || {}), p.name, p.email, SYS.id, SYS.name]);
}
// Somebody said this one isn't a gift: it is accounted for.
const notAGift = async (query, orgId, pi) => (await query("SELECT 1 AS y FROM stripe_unrecorded WHERE org_id = ? AND payment_intent = ? AND status = 'not_a_gift'", [orgId, pi])).length > 0;
// The check itself found the answer: the gift is here (or was, and a person removed it), or the money went back.
const settled = (run, orgId, pi, status) => run("UPDATE stripe_unrecorded SET status = ?, answered_at = NOW(), answered_by = ?, answered_by_name = ?, payer_name = NULL, payer_email = NULL WHERE org_id = ? AND payment_intent = ? AND status = 'open'",
  [status, SYS.id, SYS.name, orgId, pi]);
const givenBack = (run, orgId, pi) => settled(run, orgId, pi, "refunded");

// Open, and still no gift: one the webhook brought in since, or that waits on "Same gift?", is not said twice.
const OPEN = `s.status = 'open' AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = s.org_id AND g.stripe_payment_id = s.payment_intent)
  AND NOT EXISTS (SELECT 1 FROM gift_duplicate_questions q WHERE q.org_id = s.org_id AND q.external_key = 'stripe:' || s.payment_intent AND q.status = 'open')`;
const SENTENCE = "Charges on your Stripe account in the days Steward checks that are not gifts here. They are in no total until you record them.";

function mount(ctx) {
  const { requireAuth, checkWriteAccess, wrap, query, run, actor, recordGift } = ctx;
  const load = async req => (await query(`SELECT s.*, o.stripe_account_id, o.timezone FROM stripe_unrecorded s JOIN orgs o ON o.id = s.org_id WHERE s.id = ? AND s.org_id = ?`,
    [String(req.params.id), req.user.orgId]))[0];
  const answered = (row, status, who, giftId = null) => run(`UPDATE stripe_unrecorded SET status = ?, gift_id = ?, answered_at = NOW(), answered_by = ?, answered_by_name = ?, payer_name = NULL, payer_email = NULL
    WHERE id = ? AND org_id = ? AND status = 'open'`, [status, giftId, who.id, who.name, row.id, row.org_id]);
  const done = { error: "already_answered", sentence: "Somebody already answered this one. Reload to see." };

  routers.r0.get("/finance/unrecorded-charges", requireAuth, wrap(async (req, res) => {
    const rows = await query(
      `SELECT s.id, s.cents, s.charged_on, s.payer_name, s.payer_email, d.id AS donor_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name
         FROM stripe_unrecorded s
         LEFT JOIN LATERAL (SELECT * FROM donors x WHERE x.org_id = s.org_id AND s.payer_email IS NOT NULL AND LOWER(x.email) = LOWER(s.payer_email) AND x.deleted_at IS NULL AND x.erased_at IS NULL ORDER BY x.created_at LIMIT 1) d ON true
        WHERE s.org_id = ? AND ${OPEN} ORDER BY s.charged_on DESC, s.id LIMIT 200`, [req.user.orgId]);
    res.json({ sentence: SENTENCE, charges: rows.map(r => ({ id: r.id, cents: Number(r.cents), date: r.charged_on, payer: r.payer_name || r.payer_email || null,
      donorId: r.donor_id || null, donorName: r.donor_id ? r.donor_name : null, canCreate: !r.donor_id && !!(r.payer_name && r.payer_email) })) });
  }));

  routers.r0.post("/finance/unrecorded-charges/:id/not-a-gift", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const row = await load(req);
    if (!row) return res.status(404).json({ error: "not_found", sentence: "That charge is not on your list." });
    if (row.status !== "open") return res.status(409).json(done);
    await answered(row, "not_a_gift", actor(req));
    if (req.audit) req.audit.summary(`Said the ${money.formatCents(Number(row.cents))} Stripe charge of ${formatCivil(row.charged_on)} isn't a gift`, { count: 1 });
    res.json({ ok: true, sentence: `The ${money.formatCents(Number(row.cents))} charge isn't a gift. It is off this list, and in no total.` });
  }));

  routers.r0.post("/finance/unrecorded-charges/:id/record", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const row = await load(req), orgId = req.user.orgId, b = req.body || {};
    if (!row) return res.status(404).json({ error: "not_found", sentence: "That charge is not on your list." });
    if (row.status !== "open") return res.status(409).json(done);
    if (!ctx.stripe || !row.stripe_account_id) return res.status(409).json({ error: "not_connected", sentence: "Stripe isn't connected, so Steward can't read that charge. Connect it again first." });
    let ch;
    try { ch = await ctx.stripe.charges.retrieve(row.charge_id, {}, { stripeAccount: row.stripe_account_id }); }
    catch { return res.status(503).json({ error: "stripe_unavailable", sentence: "Stripe did not answer, so nothing was recorded. Try again in a minute." }); }
    const cents = (Number.isInteger(ch.amount) ? ch.amount : 0) - (ch.amount_refunded || 0);
    if (ch.status !== "succeeded" || ch.payment_intent !== row.payment_intent || cents <= 0) {
      if (ch.status === "succeeded" && cents <= 0) await givenBack(run, orgId, row.payment_intent);
      return res.status(409).json({ error: "no_money", sentence: "Stripe says that charge was given back, so there is nothing to record." });
    }
    const who = actor(req);
    const byId = async id => (await query("SELECT id, name FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL AND erased_at IS NULL", [String(id), orgId]))[0];
    let d = b.donorId ? await byId(b.donorId) : row.payer_email ? (await query("SELECT id, name FROM donors WHERE org_id = ? AND LOWER(email) = LOWER(?) AND deleted_at IS NULL AND erased_at IS NULL ORDER BY created_at LIMIT 1", [orgId, row.payer_email]))[0] : null;
    if (!d && (b.donorId || !(row.payer_email && row.payer_name))) return res.status(400).json({ error: "pick_person", sentence: "Pick the person this gift came from." });
    const amt = money.formatCents(cents);
    if (b.second !== true) {
      const g = (await SAME.findSameGifts(query, orgId, [{ donorId: d ? d.id : "", donorEmail: row.payer_email || "", donorName: d ? d.name : row.payer_name || "", amountCents: cents, occurredAt: row.charged_on }], { arrived: "notStripe" })).get(0);
      if (g && b.sameAs === g.id) {
        const put = await require("../connections/stripeSameGift").attach({ orgId, giftId: g.id, paymentId: row.payment_intent, fee: 0, feeSource: null });
        if (!put.gift) return res.status(409).json({ error: "already_a_gift", sentence: "That gift is already matched to another payment. Reload to see." });
        await answered(row, "recorded", who, g.id);
        await require("../effects/afterChange").afterChange(orgId, [put.gift.donor_id], { door: "unrecorded_charge" });
        return res.json({ ok: true, giftId: g.id, sentence: `The ${amt} charge is on the gift you already had. No second gift was written.` });
      }
      if (g) return res.status(409).json({ error: "already_on_file", giftId: g.id, sentence: SAME.formSentence(cents, g, row.charged_on, d ? d.id : null) });
    }
    if (!d) d = await require("../give/declinedGift").personFor(orgId, row.payer_email, row.payer_name, who).then(p => byId(p.id));
    const w = await recordGift({ orgId, donorId: d.id, amount: cents / 100, date: row.charged_on, type: "cash", paymentMethod: "Card", notes: "Recorded from a Stripe charge that had no gift",
      stripePaymentId: row.payment_intent, conflict: "stripe", defaultFund: false, actorId: who.id, actorName: who.name, door: "unrecorded_charge", source: "stripe",
      ledgerDescription: "Online gift via Stripe", ledgerSource: "online" });
    const giftId = w && !w.duplicate && w.gift && w.gift.id;
    if (!giftId) return res.status(409).json({ error: "already_a_gift", sentence: "This charge became a gift a moment ago. Reload to see whose." });
    await answered(row, "recorded", who, giftId);
    require("./payoutMatch").forgetOrg(orgId);
    res.status(201).json({ ok: true, giftId, donorId: d.id, sentence: `Recorded the ${amt} charge as a gift from ${d.name}, dated ${formatCivil(row.charged_on)}.` });
  }));
}

module.exports = { routers, mount, found, notAGift, givenBack, settled };
