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
//
// FIX-205 · ONCE, HOWEVER OFTEN IT IS PRESSED. The window sends what it showed as left (leftCents): if less or more is left
// now, it stops before Stripe. Stripe's refunds of the charge are added up, so when somebody else wrote
// this refund first (another press, or Stripe's own message) it is not written again. After Stripe has made a refund every
// path either writes it or says what will: nothing here ever says "nothing happened" once the card was refunded.
//   GET  /gifts/:id/refunds   what has been refunded, and what is left to refund
//   POST /gifts/:id/refund    { amount, date, reason, leftCents?, confirmStripe?, membership?, asked? }   409 membership_paid asks for `membership`: "cancel" or "keep"
//   POST /refunds/:id/undo    { reason }   UNDO-1, server/donors/refundUndo.js
"use strict";
const express = require("express");
const { lockKept } = require("../db/query");
const { onFile } = require("./refundOnce");
const { inTime } = require("../orgs/oneTurn");
const { writeRefund } = require("./refundCore");
const routers = { r1: express.Router() };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const toC = v => Math.round((Number(v) || 0) * 100);

// FIX-205: what she reads when the gift is not as her window showed it, or Stripe's answer is not a plain yes.
const saw = (seen, k) => {
  const less = k.known > 0 && (seen == null || k.left < seen), left = Math.max(0, k.left);
  const start = less ? "Something was refunded on this gift after you opened this." : "This gift changed after you opened this.";
  return { status: 409, body: { error: "refund_changed", leftCents: left, sentence: left
    ? `${start} ${usd(left)} of it is left${less ? "" : " to refund"}. Nothing was refunded just now. Close this and look at the gift before you refund more.`
    : `${start} Nothing is left to refund. Nothing was refunded just now. Close this and look at the gift.` } };
};
const UNKNOWN = "Stripe didn't answer, so the refund may or may not have gone through. If it did, Steward records it as soon as Stripe says so. Look at the gift again in a few minutes before you try again.";
const LATER = cents => ({ status: 502, body: { error: "refund_not_saved", sentence: `${usd(cents)} went back to the card, but Steward couldn't save it just now. Steward records it as soon as Stripe says so. Look at the gift again in a few minutes before you refund more.` } });
// Stripe answered, and its answer was no. Anything else (no answer, a server error, the same key still being worked on or
// used with another reason) may be a refund that was made. The library's own names for them.
// FIX-247: "too many requests" (429) says nothing about the refund, so it is never a no.
const saidNo = e => ![409, 429].includes(e.statusCode) && ["StripeInvalidRequestError", "StripeCardError", "StripeAuthenticationError", "StripePermissionError"].includes(e.type);
// FIX-247: Stripe's library asks again by itself when no answer came (after a dropped line even when told not to), and a no to the
// second ask says nothing about the first. So the asks really sent are counted, by the refund's key, and only a no to a lone ask is one.
const sent = new Map();
let counting = null;
function countAsks(stripe) {
  if (counting === stripe) return;
  counting = stripe;
  stripe.on("request", r => { if (sent.has(r.idempotency_key)) sent.set(r.idempotency_key, sent.get(r.idempotency_key) + 1); });
}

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

  // The refund, written down. The card may already be refunded, so each way out says what became of it.
  async function write({ req, g, k, cents, back, day, reason, seen, membership, asked }) {
    const orgId = req.user.orgId, card = !!g.stripe_payment_id, who = actor(req);
    for (let was = k, go = 0; go < 4; go++) {
      if (card) {
        // Still to write down, by Stripe's own refunds. An answer without them: only what appeared since this began.
        const toWrite = back != null ? back - was.known : cents - Math.max(0, was.known - k.known);
        if (toWrite <= 0) {
          if (req.audit) { req.audit.entity("gift", g.id, g.donor_name || null); req.audit.action("refunded"); req.audit.summary(`Pressed Refund for ${usd(cents)} of ${g.donor_name || "a donor"}'s gift. That refund was already on it, so nothing was written`); }
          return { status: 200, body: { giftId: g.id, cents, already: true, leftCents: Math.max(0, was.left), stripe: true,
            sentence: `${usd(cents)} went back to the card, and ${was.gone ? "Steward has already taken this gift off" : "it is already on this gift"}. Nothing was written twice.` } };
        }
        if (toWrite < cents || was.left < cents) return LATER(cents);   // part of it is on file: Stripe's message says the rest
      } else if (was.gone) return { status: 404, body: { error: "Gift not found" } };
      else if (was !== k) return saw(seen, was);
      let w;
      try { w = await writeRefund(ctx, { orgId, g, cents, was, day, reason, who, membership, asked }); }
      catch (e) {
        if (!card || !e.notSaved) throw e;
        console.error(`[refund] gift ${g.id}: refunded in Stripe and not saved:`, e.message);
        return LATER(cents);
      }
      if (w.moved) { was = w.now; continue; }
      const { refundId, voided, reissued, receiptLeft, netC, full, words } = w;
      if (req.audit) { req.audit.entity("gift", g.id, g.donor_name || null); req.audit.action("refunded");
        req.audit.summary(`Refunded ${usd(cents)} of ${g.donor_name || "a donor"}'s ${usd(was.giftC)} gift on ${day}. Reason: ${reason}`); }
      return { status: 201, body: {
        refundId, giftId: g.id, cents, full, netCents: netC, stripe: card, voided, reissued, ...(receiptLeft ? { receiptLeft } : {}),
        sentence: [`Recorded a ${usd(cents)} refund of the ${usd(was.giftC)} gift${full ? ", refunded in full" : `; ${usd(netC)} remains`}.`,
          card ? `Stripe is refunding ${usd(cents)} to the card.` : null,
          ...words].filter(Boolean).join(" "),
      } };
    }
    return card ? LATER(cents) : saw(seen, await onFile(query, orgId, g.id));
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
      const k = await onFile(query, orgId, g.id, { hold: true });
      if (k.gone) return { status: 404, body: { error: "Gift not found" } };
      const seen = Number.isInteger(b.leftCents) ? b.leftCents : null;   // none: a window opened before FIX-205
      if (seen != null && seen !== k.left) return saw(seen, k);
      if (seen == null && k.giftC !== toC(g.amount)) return { status: 409, body: { error: "changed", sentence: "This gift's amount changed while you were refunding it. Open it again to see it as it is now." } };
      if (cents > k.left) return { status: 409, body: { error: "over_refund", leftCents: k.left,
        sentence: k.left > 0 ? `Only ${usd(k.left)} of this ${usd(k.giftC)} gift is left to refund.` : "This gift is already refunded in full." } };
      const now = { ...k.row, donor_name: g.donor_name };
      // FIX-272: the last of a gift that paid for a membership asks about it first, before any card is refunded. A window opened before this
      // reads the question as its error, and nothing was refunded.
      const membership = ["cancel", "keep"].includes(b.membership) ? b.membership : null;
      const asked = String(b.asked || "");   // what the question was about: a yes to something else is asked again
      if (cents === k.left) {
        const q = await require("../core/renewalBack").ask({ query }, orgId, g.id, "refund", { answer: membership, asked });
        if (q) return { status: 409, body: { error: "membership_paid", ...q, sentence: q.message } };
      }
      // A Stripe gift: the money goes back to the card too, and only on a confirm that names the amount.
      let back = null;   // everything Stripe has given back on this charge, once it has made this one
      if (now.stripe_payment_id) {
        if (b.confirmStripe !== true || toC(b.confirmAmount) !== cents) {
          return { status: 409, body: { error: "stripe_confirm", cents,
            sentence: `This gift was paid by card through Stripe. Refunding it sends ${usd(cents)} back to ${g.donor_name || "the donor"}'s card. Refund ${usd(cents)}?` } };
        }
        const [org] = await query("SELECT stripe_account_id FROM orgs WHERE id=?", [orgId]);
        if (!ctx.stripe || !org || !org.stripe_account_id) return { status: 409, body: { error: "stripe_not_connected", sentence: "Stripe is not connected, so the card can't be refunded from here. Refund it in Stripe; Steward records it when Stripe says so." } };
        await require("../shared/raceHold").at(`refund:${g.id}`);
        await lockKept();   // FIX-197: before the card, and never after it: a refund Stripe has made is always recorded
        // One key for one refund of the gift as it stands. When Stripe took part off the gift itself, only a window that has
        // seen that may start a second refund of the same size: an older one is asking for the first again.
        const key = `steward-refund:${g.id}:${k.rows}:${cents}${seen != null && k.facts > 0 ? `:${k.left}` : ""}`;
        // Her reason stays in Steward: Stripe refuses a key asked again with other details, and she may word it differently.
        try {
          // The first try has most of the time, because a second one is turned away while the first is still being made.
          countAsks(ctx.stripe); sent.set(key, 0);
          const r = await inTime(25000, ctx.stripe.refunds.create({ payment_intent: now.stripe_payment_id, amount: cents, metadata: { steward_gift_id: g.id }, expand: ["charge.refunds"] },
            { stripeAccount: org.stripe_account_id, idempotencyKey: key, timeout: 20000, maxNetworkRetries: 1 }), "refunds.create");
          back = require("../../shared/numbers/refunds").stripeGivenBackCents(r, cents);
        } catch (e) {
          if (saidNo(e) && sent.get(key) === 1) return { status: 502, body: { error: "stripe_refused", sentence: `Stripe did not make the refund: ${e.message}. Nothing was recorded.` } };
          console.error(`[refund] gift ${g.id}: Stripe's answer never came (${e.type || e.name})`);
          return { status: 502, body: { error: "stripe_unknown", sentence: UNKNOWN } };
        } finally { sent.delete(key); }
      } else await lockKept();
      return write({ req, g: now, k, cents, back, day, reason, seen, membership, asked });
    });
    res.status(out.status).json(out.body);
  }));
  return {};
}

module.exports = { routers, mount, refundedCents };
