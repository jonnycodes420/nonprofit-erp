// shared/numbers/ledgerTotals.js · NUMBERS-13 item 1. THE TRANSACTIONS TOTALS ROW IS ITS ROWS, ADDED.
//
// A refund is a ledger row of type income with a negative amount (the refund path writes it so, and a
// refund is never an edit to its gift). The totals row subtracted it, which is right; each row drew it as
// "+-$15", so a treasurer adding the rows she could see got $260 more than the total (the fleet read
// +$58,540.70 against +$58,415.70 and called the total stale; it was live, and moved with every gift).
// One rule now, for the row and the total: a line is money in, a refund, or money out, and the total is
// those three added in cents. The Transactions screen and the truth check (tests/lib/numbers13Checks.js)
// both read it. Pure: no clock, no database, so the browser bundles it.
"use strict";

const centsOf = v => Math.round(Number(v || 0) * 100);

// "in" (income above zero), "refund" (income below zero) or "out" (an expense). A zero line is "in".
function lineKind(row) {
  if (!row) return "in";
  if (row.type === "expense") return "out";
  return centsOf(row.amount) < 0 ? "refund" : "in";
}

// What the row shows: its sign and its size in cents. "+" for money in, "−" for a refund or money out.
function lineView(row) {
  const kind = lineKind(row);
  return { kind, sign: kind === "in" ? "+" : "−", cents: Math.abs(centsOf(row && row.amount)) };
}

// HONEST-7 item 4 (fleet: "The arrow is inverted in both directions, and the $12.50 expense sorts by absolute value
// ... while refunds sort by signed value"): a line's signed amount in cents, as the row shows it: money in above zero,
// a refund or money out below. The Transactions sort reads it; `dir` -1 is largest first (the arrow ↓), 1 smallest first (↑).
function signedCents(row) {
  const v = lineView(row);
  return v.kind === "in" ? v.cents : -v.cents;
}
const byAmount = dir => (a, b) => dir * (signedCents(a) - signedCents(b));

const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });

// The totals row: every line given, added by kind. netInCents is money in less refunds, the old
// "+" line; netCents is that less money out.
function ledgerTotals(rows) {
  let inCents = 0, refundedCents = 0, outCents = 0, count = 0;
  for (const r of rows || []) {
    if (!r) continue;
    count++;
    const v = lineView(r);
    if (v.kind === "in") inCents += v.cents;
    else if (v.kind === "refund") refundedCents += v.cents;
    else outCents += v.cents;
  }
  const netInCents = inCents - refundedCents;
  const sentence = `The ${count} ${count === 1 ? "line" : "lines"} above, added: ${usd(inCents)} in`
    + (refundedCents ? `, ${usd(refundedCents)} refunded` : "")
    + `, ${usd(outCents)} out.`
    + (refundedCents ? ` Money in less refunds is ${usd(netInCents)}.` : "");
  return { count, inCents, refundedCents, outCents, netInCents, netCents: netInCents - outCents, sentence };
}

module.exports = { lineKind, lineView, ledgerTotals, signedCents, byAmount };
