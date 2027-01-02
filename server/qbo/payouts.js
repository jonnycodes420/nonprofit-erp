// server/qbo/payouts.js · QBO-2 item 4. ONE PAYOUT, ONE DEPOSIT, FOR EXACTLY WHAT REACHED THE BANK.
//
// What a payout was made of is read from Stripe and kept by server/connections/stripePayouts.js, which also marks the gifts
// in it as deposited that day. When each payout goes as one deposit, the deposit is built from those lines: a line for each
// gift at what the card was charged, a negative line for each refund the payout took out, and the fees. If that isn't what
// reached the bank, to the cent, nothing is sent and Pending names the difference. It is never rounded.
//
// A deposit somebody named by hand (a check run, a PayPal or Square transfer) has no statement behind it. It goes as its
// gifts less their fees, as it always has.
"use strict";
const { query } = require("../../db");
const { formatCents } = require("../money/cents");
const BG = require("../../shared/numbers/booksGifts"), int = BG.whole;
const { stripeAccountOf } = require("../donors/refundFacts");
const { useStripe, refresh, stored } = require("../connections/stripePayouts");
const E = require("./entries");
const GP = require("./giftParts");

// What the plan and the send both need in deposit mode, read once. A gift's payout is the one Stripe says it was in, whatever
// name a person gave its deposit.
async function load({ orgId, realmId, since, pending }) {
  const payouts = await stored(orgId), byPi = new Map();
  for (const p of payouts.values()) for (const l of p.lines) if (l.kind === "charge" && l.pi) byPi.set(l.pi, p.ref);
  // A gift wholly refunded is never pending by itself, but its charge is still in the payout it arrived in.
  if (byPi.size) {
    const q = require("./qboSync").pendingRowsSql(orgId, since, { whollyRefunded: true });
    pending.push(...(await query(q.sql, q.args)).filter(g => byPi.has(g.stripe_payment_id)));
  }
  for (const g of pending) if (g.stripe_payment_id && byPi.has(g.stripe_payment_id)) g.deposit_ref = byPi.get(g.stripe_payment_id);
  return { payouts, stripeOn: !!(await stripeAccountOf(orgId)), refundsByGift: await E.refundsOf(orgId, pending.map(g => g.id)), waiting: await E.refundsWaiting(orgId, realmId, since) };
}

// ── ONE PAYOUT'S LINES (pure) ─────────────────────────────────────────────
// `gifts` are its pending gifts. Returns { ok, items: [{ g, landing }], refunds, otherFeeCents, bankCents, day, sent } or
// { ok: false, sentence, gift? }. `sent` is, for each gift, its own lines; a refund of a gift in the same payout rides in
// `refunds` with `own: true`.
function assemble({ ref, gifts, money, map, lines, landingFor }) {
  const p = money.payouts.get(ref), no = (sentence, gift = null) => ({ ok: false, sentence, gift });
  const place = g => GP.landingsOf(GP.partsOf(g, lines), map, landingFor);
  const refunds = [], items = [], sent = new Map();
  const add = g => {
    const placed = place(g);
    if (!placed.ok) return placed.landing;
    items.push(...placed.items); sent.set(g.id, placed.items);
    return null;
  };
  if (!p) {
    for (const g of gifts) { const bad = add(g); if (bad) return no(bad.sentence, g); }
    return { ok: true, items, refunds, otherFeeCents: 0, bankCents: null, day: null, sent };
  }
  const hold = why => no(`${formatCents(p.bankCents)} reached the bank in this payout, and ${why} Nothing was sent.`);
  const byPi = new Map(gifts.filter(g => g.stripe_payment_id).map(g => [g.stripe_payment_id, g])), used = new Set(), taken = new Set();
  let otherFeeCents = 0;
  for (const l of p.lines.filter(x => x.kind === "charge")) {
    const g = l.pi ? byPi.get(l.pi) : null;
    if (!g) {
      // Charged and given back whole inside one payout: nothing to record but Stripe's fee.
      const back = p.lines.find(x => x.kind === "refund" && x.pi === l.pi && l.pi && x.gross === -l.gross && !taken.has(x.id));
      if (!back) return hold(`${formatCents(l.gross)} of it is a charge Steward has no unsent gift for, a difference of ${formatCents(l.gross)}. Open the payout in Finance to see whose it is.`);
      taken.add(back.id); otherFeeCents += l.fee + back.fee;
      continue;
    }
    const its = money.refundsByGift.get(g.id) || [], whole = int(g.cents) + BG.total(its);
    if (whole !== l.gross) return hold(`Stripe charged ${formatCents(l.gross)} for ${g.donor_name}'s gift, which Steward has at ${formatCents(whole)}, a difference of ${formatCents(Math.abs(l.gross - whole))}.`);
    const bad = add({ ...g, cents: l.gross, gift_cents: l.gross, fee_cents: l.fee });
    if (bad) return no(bad.sentence, g);
    used.add(g.id);
  }
  const stray = gifts.find(g => !used.has(g.id));
  if (stray) return hold(`${stray.donor_name}'s gift of ${formatCents(int(stray.cents))} isn't one of the charges Stripe lists in it.`);
  for (const l of p.lines.filter(x => x.kind !== "charge" && !taken.has(x.id))) {
    if (l.kind === "fee") { otherFeeCents += -l.net; continue; }
    const cents = -l.gross, g = l.pi ? byPi.get(l.pi) : null, spent = new Set(refunds.map(r => r.key));
    const own = g && (money.refundsByGift.get(g.id) || []).find(r => r.cents === cents && !spent.has(r.key));
    const held = !own && l.pi && money.waiting.find(r => r.pi === l.pi && r.cents === cents && r.waits);
    if (held) return no(held.waits);
    const later = !own && l.pi && money.waiting.find(r => r.pi === l.pi && r.cents === cents && !spent.has(r.key) && !r.problem);
    if (!(cents > 0) || (l.kind !== "refund" && !own && !later) || (!own && !later))
      return hold(`${formatCents(Math.abs(cents))} ${cents > 0 ? "was taken out of it as" : "was added to it as"} ${l.kind === "refund" ? "a refund Steward doesn't have on a gift it sent" : `a Stripe ${String(l.type || "entry").replace(/_/g, " ")} Steward can't match to a gift`}, a difference of ${formatCents(Math.abs(cents))}.`);
    otherFeeCents += l.fee;
    if (later) refunds.push({ ...later, own: false });
    else {
      const its = GP.sentLines(sent.get(g.id)), back = E.putBack(refunds.filter(r => r.giftId === g.id));
      refunds.push({ id: `refund:${own.key}`, key: own.key, giftId: g.id, cents, day: own.day, name: g.donor_name, customerId: null, lines: E.mirror(its, back, cents), own: true });
    }
  }
  return { ok: true, items, refunds, otherFeeCents, bankCents: p.bankCents, day: p.day, sent };
}
// The refund lines as the deposit builder takes them.
const refundLines = (refunds, customerOf) => refunds.flatMap(r => r.lines.filter(l => l.cents > 0).map(l => ({ ...l, name: r.name, customerId: r.customerId || customerOf(r.giftId) })));

// Everything to look at in deposit mode: payout → its pending gifts, and the refunds with no payout, each sendable on its own
// or waiting with a sentence. A payout holding only a refund is here too, so the refund says why it can't go.
function groupsOf(pending, money) {
  const groups = new Map(), open = ref => groups.get(ref) || groups.set(ref, { gifts: [], refunds: [] }).get(ref), alone = [];
  for (const g of pending) if (g.deposit_ref) open(g.deposit_ref).gifts.push(g);
  for (const r of money.waiting) {
    const p = r.pi && !r.problem && !r.waits ? [...money.payouts.values()].find(x => x.lines.some(l => l.kind !== "charge" && l.pi === r.pi && -l.gross === r.cents)) : null;
    if (p) open(p.ref).refunds.push(r);
    else alone.push({ ...r, waits: r.waits ? r.waits : r.pi && money.stripeOn && !r.problem ? "Waiting for the Stripe payout this refund comes out of. It goes inside that deposit." : null });
  }
  return { groups, alone };
}

module.exports = { useStripe, refresh, stored, load, assemble, refundLines, groupsOf };
