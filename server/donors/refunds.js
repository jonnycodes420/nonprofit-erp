// server/donors/refunds.js · MONEY-4 (W-1109-Finance-27). RECORD A REFUND.
//
// There was no way to record a refund anywhere. As in Bloomerang, Little Green
// Light and Salesforce NPSP, a gift has "Record a refund": an amount (full or
// partial), a date and a reason. It writes a LINKED NEGATIVE ROW through
// recordGift (the one gift path), and the original gift stays as it was:
//   · totals net it out (shared/numbers/money.js MONEY: a refund is money that
//     went back out), and the gift reads "refunded" beside its amount;
//   · the gift count drops only on a full refund (gifts.refunded_in_full,
//     which money.js GIFT reads; kept here and nowhere else);
//   · the gift's receipt is voided, and reissued for the net amount if any
//     remains (made, not emailed: it is sent from its own Email link);
//   · a Stripe gift's refund is also made in Stripe, only after a confirm that
//     names the amount (409 stripe_confirm first). Stripe's later
//     charge.refunded echo finds the refund on file and changes nothing.
// What a refund writes is refundCore.js (CONNECT-5), which a giving source's refund goes through too.
//   GET  /gifts/:id/refunds   what has been refunded, and what is left to refund
//   POST /gifts/:id/refund    { amount, date, reason, confirmStripe? }
//   POST /refunds/:id/undo    { reason }   UNDO-1, server/donors/refundUndo.js
"use strict";
const express = require("express");
const { lockKept } = require("../db/query");
const routers = { r1: express.Router() };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const toC = v => Math.round((Number(v) || 0) * 100);

async function refundedCents(query, orgId, giftId) {
  const [r] = await query(require("../../shared/numbers/refunds").REFUNDED_CENTS_SQL, [orgId, giftId]);
  return Number(r && r.c) || 0;
}

function mount(ctx) {
  const { query, requireAuth, checkWriteAccess, wrap, actor, parseMoneyOrThrow, orgToday, orgTz, withAdvisoryLock } = ctx;
  const app = routers.r1;

  async function ownGift(req) {
    const [g] = await query(
      `SELECT g.*, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
        WHERE g.id=? AND g.org_id=?`, [req.params.id, req.user.orgId]);
    return g || null;
  }

  app.get("/gifts/:id/refunds", requireAuth, wrap(async (req, res) => {
    const g = await ownGift(req);
    if (!g) return res.status(404).json({ error: "Gift not found" });
    const rows = await query(`SELECT id, amount, date, refund_reason, created_by_name FROM gifts WHERE org_id=? AND refund_of=? ORDER BY date, created_at`, [req.user.orgId, g.id]);
    const giftC = toC(g.amount), refC = rows.reduce((n, r) => n - toC(r.amount), 0);
    res.json({ giftId: g.id, giftCents: giftC, refundedCents: refC, leftCents: Math.max(0, giftC - refC), stripe: !!g.stripe_payment_id,
      refunds: rows.map(r => ({ id: r.id, cents: -toC(r.amount), date: String(r.date || "").slice(0, 10), reason: r.refund_reason || "", by: r.created_by_name || "" })) });
  }));

  app.post("/gifts/:id/refund", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const b = req.body || {};
    const orgId = req.user.orgId;
    const g = await ownGift(req);
    if (!g) return res.status(404).json({ error: "Gift not found" });
    if (g.refund_of || !(toC(g.amount) > 0)) return res.status(409).json({ error: "not_a_gift", sentence: "Only a gift above $0 can be refunded." });
    // IMPORT-11: a scheduled gift (dated after today) has not come in, so there is nothing to give back until its day
    if (g.scheduled_on && String(g.scheduled_on) > orgToday(await orgTz(orgId))) return res.status(409).json({ error: "scheduled", sentence: "This gift is dated after today, so it has not come in yet. It can be refunded from its date." });   // ORG_TZ_SEAM_OK
    let cents;
    try { cents = parseMoneyOrThrow(b.amount, "amount"); } catch (e) { return res.status(400).json({ error: e.message, code: e.code }); }
    if (!(cents > 0)) return res.status(400).json({ error: "bad_amount", sentence: "A refund needs an amount above $0." });
    const day = ISO.test(String(b.date || "")) ? String(b.date) : orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
    const reason = String(b.reason || "").trim().slice(0, 300);
    if (!reason) return res.status(400).json({ error: "reason_required", sentence: "Say why it is being refunded." });

    const out = await withAdvisoryLock(`gift:${g.id}`, async () => {
      // FIX-209: a decision in "Rows that may not be gifts" may have taken this gift, or part of it, since it was read
      const now = await require("./manyGifts").giftNow(query, orgId, g.id);
      if (!now) return { status: 404, body: { error: "Gift not found" } };
      if (toC(now.amount) !== toC(g.amount)) return { status: 409, body: { error: "changed", sentence: "This gift's amount changed while you were refunding it. Open it again to see it as it is now." } };
      const already = await refundedCents(query, orgId, g.id);
      const left = toC(g.amount) - already;
      if (cents > left) return { status: 409, body: { error: "over_refund", leftCents: left,
        sentence: left > 0 ? `Only ${usd(left)} of this ${usd(toC(g.amount))} gift is left to refund.` : "This gift is already refunded in full." } };
      const full = cents === left;
      // A Stripe gift: the money goes back to the card too, and only on a confirm that names the amount.
      if (g.stripe_payment_id) {
        if (b.confirmStripe !== true || toC(b.confirmAmount) !== cents) {
          return { status: 409, body: { error: "stripe_confirm", cents,
            sentence: `This gift was paid by card through Stripe. Refunding it sends ${usd(cents)} back to ${g.donor_name || "the donor"}'s card. Refund ${usd(cents)}?` } };
        }
        const [org] = await query("SELECT stripe_account_id FROM orgs WHERE id=?", [orgId]);
        if (!ctx.stripe || !org || !org.stripe_account_id) return { status: 409, body: { error: "stripe_not_connected", sentence: "Stripe is not connected, so the card can't be refunded from here. Refund it in Stripe; Steward records it when Stripe says so." } };
        await require("../shared/raceHold").at(`refund:${g.id}`);
        await lockKept();   // FIX-197: before the card, and never after it: a refund Stripe has made is always recorded
        try {
          await ctx.stripe.refunds.create({ payment_intent: g.stripe_payment_id, amount: cents, metadata: { steward_gift_id: g.id, reason: reason.slice(0, 200) } },
            { stripeAccount: org.stripe_account_id, idempotencyKey: `steward-refund:${g.id}:${already}:${cents}` });
        } catch (e) {
          return { status: 502, body: { error: "stripe_refused", sentence: `Stripe did not make the refund: ${e.message}. Nothing was recorded.` } };
        }
      } else await lockKept();
      const who = actor(req);
      const { refundId, voided, reissued, netC, words } = await require("./refundCore").writeRefund(ctx, { orgId, g, cents, left, day, reason, who });
      if (req.audit) { req.audit.entity("gift", g.id, g.donor_name || null); req.audit.action("refunded");
        req.audit.summary(`Refunded ${usd(cents)} of ${g.donor_name || "a donor"}'s ${usd(toC(g.amount))} gift on ${day}. Reason: ${reason}`); }
      return { status: 201, body: {
        refundId, giftId: g.id, cents, full, netCents: netC, stripe: !!g.stripe_payment_id, voided, reissued,
        sentence: [`Recorded a ${usd(cents)} refund of the ${usd(toC(g.amount))} gift${full ? ", refunded in full" : `; ${usd(netC)} remains`}.`,
          g.stripe_payment_id ? `Stripe is refunding ${usd(cents)} to the card.` : null,
          ...words].filter(Boolean).join(" "),
      } };
    });
    res.status(out.status).json(out.body);
  }));
  return {};
}

module.exports = { routers, mount, refundedCents };
