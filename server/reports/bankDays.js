// server/reports/bankDays.js · FIX-314. THE DEPOSITS FILE GOES BY THE DAY THE BANK SHOWS.
//
// The gift file is one row per gift, by the gift's own date. The deposits file is one line per deposit, and a bank statement has
// that line once, on one day, whatever days its gifts carry. So it picks a gift by the day its money reached the bank; a gift
// on no deposit, and one that is no money (stock, in kind), stay on their own day.
//
// A gift Stripe lists in a payout is on THAT payout here, whatever day or name a person gave it, as QuickBooks is sent it
// (server/qbo/payouts.js). So is a refund that came out of one. Nothing is written: what the person set stays on the gift.
"use strict";
const { query } = require("../../db");
const { whole } = require("../../shared/numbers/booksGifts");
const { FILE_DAY, GIVEN_HERE, parts } = require("../../shared/numbers/bankDay");
const { REFUNDS_SQL } = require("../../shared/numbers/refundFacts");

// What Stripe's payouts say, for one organization: where each gift and refund in them belongs when its own row says something
// else (`moved`: gift id → { ref, day }), and each payout with its fee for each gift.
async function stripeDays(orgId) {
  const payouts = [...(await require("../connections/stripePayouts").stored(orgId)).values()];
  if (!payouts.length) return { payouts: [], moved: {} };
  const at = new Map(), backs = new Map(), moved = {};
  for (const p of payouts) for (const l of p.lines) {
    if (!l.pi) continue;
    if (l.kind === "charge") at.set(l.pi, { ref: p.ref, day: p.day, fee: l.fee });
    else if (l.kind === "refund") backs.set(l.pi, [...(backs.get(l.pi) || []), { ref: p.ref, day: p.day, cents: -l.gross }]);
  }
  const pis = [...at.keys()];
  for (const g of await query(`SELECT g.id, g.stripe_payment_id AS pi FROM unnest(?::text[], ?::text[], ?::text[]) AS x(pi, ref, day)
      JOIN gifts g ON g.org_id = ? AND g.stripe_payment_id = x.pi
     WHERE COALESCE(g.deposit_ref, '') <> x.ref OR COALESCE(LEFT(g.deposited_on, 10), '') <> x.day`, [pis, pis.map(k => at.get(k).ref), pis.map(k => at.get(k).day), orgId]))
    moved[g.id] = { ref: at.get(g.pi).ref, day: at.get(g.pi).day };
  // A refund written down here is a row of its own. Each of Stripe's refund lines is one of them, by its payment and its cents.
  if (backs.size) for (const r of await query(`SELECT * FROM (${REFUNDS_SQL}) r WHERE r.row_id IS NOT NULL AND r.stripe_payment_id = ANY(?) ORDER BY r.day, r.row_id`, [orgId, orgId, [...backs.keys()]])) {
    const lines = backs.get(r.stripe_payment_id), i = lines.findIndex(l => l.cents === whole(r.cents));
    if (i >= 0) { const [l] = lines.splice(i, 1); moved[r.row_id] = { ref: l.ref, day: l.day }; }
  }
  return { payouts, moved };
}

// FILE_DAY's two arguments: each moved gift's day, as JSON, and the kinds of gift that are no money.
const dayArgs = (moved, nonCashTypes) => [JSON.stringify(Object.fromEntries(Object.entries(moved).map(([id, x]) => [id, x.day]))), [...nonCashTypes]];

// The payouts to put in a file from `from` to `to`: those with a line for one of this organization's gifts, or a refund of one.
// A Stripe account can take other money too, and a payout of nothing but that isn't Steward's to list.
async function payoutsIn(orgId, { payouts }, from, to) {
  const here = payouts.filter(p => p.day >= from && p.day <= to), pis = [...new Set(here.flatMap(p => p.lines.map(l => l.pi).filter(Boolean)))];
  if (!pis.length) return [];
  const known = await query(`SELECT stripe_payment_id AS pi, id FROM gifts WHERE org_id = ? AND stripe_payment_id = ANY(?)
     UNION SELECT stripe_payment_id, NULL FROM gift_refund_facts WHERE org_id = ? AND stripe_payment_id = ANY(?)`, [orgId, pis, orgId, pis]);
  const ids = new Map(known.filter(k => k.id).map(k => [k.pi, k.id])), ours = new Set(known.map(k => k.pi));
  return here.filter(p => p.lines.some(l => ours.has(l.pi))).map(p => ({ ref: p.ref, day: p.day, bankCents: p.bankCents,
    feeByGift: new Map(p.lines.filter(l => l.kind === "charge" && ids.has(l.pi)).map(l => [ids.get(l.pi), l.fee])) }));
}

// ── WHY IT ISN'T THE GIFT FILE'S TOTAL ────────────────────────────────────
// The gifts in this file whose own date is outside it, and the gifts of these days whose money is in another file. Each part
// is a sum and its gifts, so the sentence opens them. `rows` are the file's; `where` and `args` pick the gifts of these days.
async function crossing({ rows, from, to, where, args, days }) {
  const byGift = new Map();
  for (const r of rows) if (r.date < from || r.date > to) {
    const g = byGift.get(r.giftId) || { giftId: r.giftId, date: r.date, donorName: r.donorName, paymentMethod: r.paymentMethod, fund: r.fund, cents: 0 };
    g.cents += r.cents; byGift.set(r.giftId, g);
  }
  const inside = [...byGift.values()];
  const away = (await query(GIVEN_HERE(where), [...days, ...args, from, to]))
    .map(r => ({ giftId: r.id, date: r.date, donorName: r.name, paymentMethod: r.method || "", fund: r.fund || "", cents: whole(r.cents), bankDay: r.bank_day }));
  return parts({ inside, away, from, to });
}

module.exports = { stripeDays, FILE_DAY, dayArgs, payoutsIn, crossing };
