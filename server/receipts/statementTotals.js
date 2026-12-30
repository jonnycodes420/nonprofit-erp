// statementTotals.js — COMMS-2. THE YEAR-END STATEMENT'S MONEY, IN CENTS.
//
// One function turns a donor's gift rows for a tax year into the statement's
// line items and totals. It used to add floating-point dollars, and it trusted
// `deductible_amount` even after a partial refund had lowered `amount` under
// it, so a statement could claim more was deductible than was ever given.
//
// The rules, the same ones a single gift receipt follows:
//   · the gift amount is what was given, net of refunds (a refund lowers it, a
//     full refund removes the gift);
//   · the deductible part is the amount minus any goods or services received
//     (`deductible_amount` when it was stored, e.g. an event ticket's fair
//     market value), never more than the amount and never below zero;
//   · a gift the org LOST a dispute over was taken back, so it is not on the
//     statement; a sample gift is not real and is never on one.
// Every sum is integer cents, converted once, by money.js.
//
// YEAREND-1, on a year's statement (`{ year: true }`):
//   · a refund is its own line, straight after the gift it refunds, and takes off only what was
//     still deductible (deductible.js netDeductibleCents), so a refunded gala seat can't push the
//     deductible total below zero. The refund of a gift from an earlier year is a line on its own
//     day; `refunded` says what that gift was and what had gone back before this year;
//   · the refund of a gift that is not on the statement (a lost dispute, a sample, a credit) is not
//     on it either;
//   · a $0 row is not a line;
//   · each line says what it is (`kind`), what was received for it (`goodsCents`, `goods`) and,
//     for a refund, the day of the gift it refunds (`ofDate`).
// YEAREND-1b, the same: a gift of property (in-kind, stock) is a line that describes it, as its receipt does
// (receiptParts.js nonCash), with no value and nothing in either total: the donor determines the value (IRS Pub 1771).
// One that went back is not a line; `propertyIds` is every row of property, on a line or not, for the books.
// FIX-180: a line of money from an IRA, a donor-advised fund or a workplace giving program says which (`elsewhere`), and has
// $0 deductible; so has its refund. The paper, the email and the preview say why from that.
const { toCents, toDollars } = require("../money/cents");
const { giftDeductibleCents, giftFmvCents, netDeductibleCents } = require("../../shared/numbers/deductible");
const { deductibleElsewhere } = require("../../shared/numbers/deductibleElsewhere");

const cents = v => toCents(String(v ?? "0")) ?? 0;
const day = d => (d ? String(d).slice(0, 10) : "");

// NUMBERS-2: a year-end statement (`{ year: true }`) leaves out soft and
// matching credit rows: they are recognition, not money this person gave, and
// a tax statement must not print them. A single gift receipt passes nothing.
const { CREDIT_TYPES, isCredit } = require("../money/creditTypes");

const { add } = require("../../shared/numbers/statementYear");
const { nonCash, isNonCashGift } = require("./receiptParts");
// What a statement's lines say about property, to tell whether a paper still says what is on file: no total moves when
// property changes. `say` writes an entry's civil day the way a stored line has it.
const propertyKey = (lines, say = d => d) => JSON.stringify((lines || []).filter(l => l.kind === "property")
  .map(l => [l.date ? say(l.date) : "", l.description || "", l.stock || "", !!l.partReturned, l.giver || ""].join("|")).sort());

// Why a gift row is not on a year's statement, or null when it is.
function offStatement(g) {
  if (g.is_sample === true) return "sample";
  if (String(g.dispute_status || "") === "lost") return "lost_dispute";
  if (isCredit(g.type)) return "credit";
  return null;
}

// What was received for one gift: { cents, words }. A row marked Partly a gift keeps only its gift part in `amount`
// (nothing comes off it again), and still bought something, so it says so too.
function goodsOf(g) {
  const told = cents(g.quid_pro_quo_value);
  const off = giftFmvCents(g);
  if (!(told > 0) && !(off > 0)) return null;
  return { cents: told > 0 ? told : off, words: String(g.quid_pro_quo_desc || "").trim() || "goods or services", takenOff: off > 0 };
}

function statementLines(gifts, { year = false, refunded = null } = {}) {
  if (!year) {
    const kept = gifts.filter(g => g.is_sample !== true && String(g.dispute_status || "") !== "lost");
    const lines = kept.map(g => ({ id: g.id, date: g.date, amountCents: cents(g.amount),
      // NUMBERS-9 item 2: the one rule (shared/numbers/deductible.js), the letter's and the list's too:
      // the stored deductible, else the gift less the fair market value received, never below $0.
      deductibleCents: giftDeductibleCents(g), elsewhere: deductibleElsewhere(g), paymentMethod: g.payment_method || "" }));
    return totals(lines);
  }
  const byId = new Map(gifts.map(g => [g.id, g]));
  const parentOf = g => (g.refund_of ? byId.get(g.refund_of) || (refunded && refunded.get(g.refund_of) && refunded.get(g.refund_of).gift) || null : null);
  const all = gifts.filter(g => cents(g.amount) !== 0 && !offStatement(g) && !(parentOf(g) && offStatement(parentOf(g))));
  const isProperty = g => isNonCashGift(parentOf(g) || g);
  const owned = all.filter(isProperty), on = all.filter(g => !isProperty(g));
  const sorted = on.slice().sort((a, b) => day(a.date).localeCompare(day(b.date)) || String(a.id).localeCompare(String(b.id)));
  const soFar = new Map();   // gift id -> cents refunded before this line
  const refundsOf = new Map();
  const heads = [];
  for (const g of sorted) {
    const parent = cents(g.amount) < 0 ? parentOf(g) : null;
    if (parent && byId.has(parent.id)) refundsOf.set(parent.id, [...(refundsOf.get(parent.id) || []), g]);
    else heads.push(g);
  }
  const line = g => {
    const amount = cents(g.amount);
    const parent = amount < 0 ? parentOf(g) : null;
    let deductible;
    if (parent) {
      const prior = soFar.has(parent.id) ? soFar.get(parent.id) : ((refunded && refunded.get(parent.id) && refunded.get(parent.id).priorCents) || 0);
      deductible = netDeductibleCents(parent, prior - amount) - netDeductibleCents(parent, prior);
      soFar.set(parent.id, prior - amount);
    } else deductible = giftDeductibleCents(g);
    const goods = amount > 0 ? goodsOf(g) : null;
    return { id: g.id, date: g.date, amountCents: amount, deductibleCents: deductible, elsewhere: deductibleElsewhere(parent || g), paymentMethod: g.payment_method || "",
      kind: amount < 0 ? "refund" : "gift", ofDate: parent ? day(parent.date) : null,
      goodsCents: goods ? goods.cents : 0, goods: goods ? goods.words : null, goodsTakenOff: !!(goods && goods.takenOff) };
  };
  const lines = [], onDay = new Map();   // a refund keeps its place under the gift it refunds
  const headDay = l => onDay.get(l.id) || day(l.date);
  for (const h of heads) for (const r of refundsOf.get(h.id) || []) onDay.set(r.id, day(h.date));
  for (const h of heads) { lines.push(line(h)); for (const r of refundsOf.get(h.id) || []) lines.push(line(r)); }
  for (const g of owned) {
    const back = add(owned, r => (r.refund_of === g.id ? -cents(r.amount) : 0));
    if (cents(g.amount) <= back) continue;   // a return, or property that all went back
    const told = cents(g.quid_pro_quo_value), p = nonCash(g);
    lines.push({ id: g.id, date: g.date, kind: "property", amountCents: 0, deductibleCents: 0, description: p.description, ...(p.unprinted ? { unprinted: true } : {}), stock: p.stock && p.stock !== p.description ? p.stock : null,
      partReturned: back > 0, goodsCents: told > 0 ? told : 0, goods: told > 0 ? String(g.quid_pro_quo_desc || "").trim() || "goods or services" : null });
  }
  lines.sort((a, b) => headDay(a).localeCompare(headDay(b)));
  return { ...totals(lines), propertyIds: owned.map(g => g.id) };
}

function totals(lines) {
  const totalCents = lines.reduce((s, l) => s + l.amountCents, 0);
  const deductibleCents = lines.reduce((s, l) => s + l.deductibleCents, 0);
  return { lines, totalCents, deductibleCents, totalAmount: toDollars(totalCents), totalDeductible: toDollars(deductibleCents) };
}

module.exports = { statementLines, offStatement, propertyKey, CREDIT_TYPES };
