// shared/numbers/amountQuery.js · FIX-65 item 4. A SEARCH BOX THAT TAKES AN AMOUNT.
//
// Fleet (F5): typing "250" in Transactions found nothing, because the box only looked for the words. Now a search that
// is an amount finds the lines of exactly that amount, and two amounts with a dash between them find the range:
//   "250", "$250", "$250.00", "1,250.50"   -> exactly that many cents
//   "250-300", "$250 - $300", "250 to 300" -> from the smaller to the larger, both ends included
// Anything else (a name, a note, "Invoice 2501") is not an amount, and the box searches the words as before.
// Cents are read from the digits as typed, never through a float. A line's amount is the size it shows
// (ledgerTotals.lineView: a $250 refund reads "−$250.00", and "250" finds it). Pure, so the browser bundles it.
"use strict";

const NUM = String.raw`\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?`;
const ONE = new RegExp(`^${NUM}$`);
const TWO = new RegExp(`^${NUM}\\s*(?:-|\u2013|\u2014|to)\\s*${NUM}$`, "i");
const cents = (whole, frac) => Number(whole.replace(/,/g, "")) * 100 + Number((frac || "").padEnd(2, "0") || 0);

// null when the text is not an amount; else { min, max } in cents.
function parseAmountQuery(text) {
  const s = String(text == null ? "" : text).trim();
  if (!s) return null;
  let m = s.match(ONE);
  if (m) { const c = cents(m[1], m[2]); return { min: c, max: c }; }
  m = s.match(TWO);
  if (m) { const a = cents(m[1], m[2]), b = cents(m[3], m[4]); return { min: Math.min(a, b), max: Math.max(a, b) }; }
  return null;
}

const inRange = (c, q) => !!q && c >= q.min && c <= q.max;

const PLACEHOLDER = "Search words, an amount ($250) or a range (250-300)";

module.exports = { TWO, parseAmountQuery, inRange, PLACEHOLDER };
