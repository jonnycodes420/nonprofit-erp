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
const { toCents, toDollars } = require("../money/money");
const { giftDeductibleCents } = require("../../shared/numbers/deductible");

const cents = v => toCents(String(v ?? "0")) ?? 0;

// NUMBERS-2: a year-end statement (`{ year: true }`) leaves out soft and
// matching credit rows: they are recognition, not money this person gave, and
// a tax statement must not print them. A single gift receipt passes nothing.
const CREDIT_TYPES = new Set(["soft credit", "soft-credit", "soft_credit", "matching gift credit", "matched gift credit", "hard credit reversal"]);

function statementLines(gifts, { year = false } = {}) {
  const kept = gifts.filter(g => g.is_sample !== true && String(g.dispute_status || "") !== "lost"
    && !(year && CREDIT_TYPES.has(String(g.type || "").trim().toLowerCase())));
  const lines = kept.map(g => {
    const amount = cents(g.amount);
    // NUMBERS-9 item 2: the one rule (shared/numbers/deductible.js), the letter's and the list's too:
    // the stored deductible, else the gift less the fair market value received, never below $0.
    const deductible = giftDeductibleCents(g);
    return { id: g.id, date: g.date, amountCents: amount, deductibleCents: deductible, paymentMethod: g.payment_method || "" };
  });
  const totalCents = lines.reduce((s, l) => s + l.amountCents, 0);
  const deductibleCents = lines.reduce((s, l) => s + l.deductibleCents, 0);
  return { lines, totalCents, deductibleCents, totalAmount: toDollars(totalCents), totalDeductible: toDollars(deductibleCents) };
}

module.exports = { statementLines, CREDIT_TYPES };
