// server/imports/fileTotal.js · HONOR-1 item 5. THE IMPORT RECEIPT FOOTS TO THE FILE.
//
// The fleet (30 Nov): "receipt file totals exclude the total row and email row so they do not match the file's
// raw total." She sums the Amount column in her spreadsheet and gets $4,310; the receipt said "File $2,155",
// because the reader had already left out the total row, and said nothing of the row with only an email.
// Now the receipt starts from the file's own column total and names every part it did not count:
//   "File total $4,310 · total row $2,155 not counted · 1 email-only row with no amount"
// so the file's raw total, the receipt (dollars in = imported + set aside) and the database agree, each
// difference said. Pure: the reader's plan and the receipt's dollars in, in cents.
"use strict";
const usd = c => (c < 0 ? "-$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });

function fileTotalOf(u, countedCents) {
  const raw = u && u.amountColumnCents;
  if (raw == null) return null;
  const rows = (u.totals || []).filter(t => t.role === "amount" && t.statedCents != null)
    .map(t => ({ sheet: t.sheet, line: t.line, label: t.subtotal ? "subtotal row" : "total row", cents: t.statedCents }));
  let named = 0; for (const r of rows) named += r.cents;   // the total rows' own stated cents, as the reader read them
  const back = (u.refunds || []).filter(r => r.amountBack).reduce((n, r) => n - r.cents, 0);   // FIX-112: what went back is in another column
  const other = raw - countedCents - named - back;   // anything else the column holds that no part counts is still said
  const emailOnly = u.emailOnlyNoAmount > 0 ? u.emailOnlyNoAmount : 0;   // a count of rows, not money
  const parts = [`File total ${usd(raw)}`, ...rows.map(r => `${r.label} ${usd(r.cents)} not counted`)];
  if (back) parts.push(`${usd(back)} of it given back`);
  if (other) parts.push(`${usd(other)} in other rows not counted`);
  if (emailOnly) parts.push(`${emailOnly.toLocaleString("en-US")} email-only ${emailOnly === 1 ? "row" : "rows"} with no amount`);
  const quiet = !rows.length && !other && !emailOnly && !back;
  return { rawCents: raw, countedCents, totalRows: rows, otherCents: other, emailOnlyNoAmount: emailOnly, balanced: raw === countedCents + named + other + back,
    sentence: quiet ? null : parts.join(" · ") };
}

module.exports = { fileTotalOf };
