// server/imports/migrations/words.js · MIGRATE-1. The sheet's sentences, once, for the screen and the PDF.
"use strict";
const usd = c => `${c < 0 ? "-" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// FIX-65: a difference is In Steward minus your file, with its sign (+ means Steward holds more).
// A plain hyphen for the minus: the PDF's Helvetica has no U+2212.
const signed = (v, kind) => (v == null ? "" : (v > 0 ? "+" : v < 0 ? "-" : "") + (kind === "money" ? usd(Math.abs(v)) : Math.abs(Number(v)).toLocaleString("en-US")));
const DIFF_SENTENCE = "Difference = In Steward minus your old system: + means Steward holds more, - means your old system says more.";
const amount = (v, kind) => (v == null ? "Not printed" : kind === "money" ? usd(v) : Number(v).toLocaleString("en-US"));
const STATES = { importing: "Importing", ties: "Ties out", differences: "Has differences", signed: "Signed" };
const day = (at, tz) => new Intl.DateTimeFormat("en-US", { timeZone: tz || "America/New_York", month: "short", day: "numeric" }).format(new Date(at));
const dayYear = (at, tz) => new Intl.DateTimeFormat("en-US", { timeZone: tz || "America/New_York", month: "short", day: "numeric", year: "numeric" }).format(new Date(at));
const stamp = (at, tz) => new Intl.DateTimeFormat("en-US", { timeZone: tz || "America/New_York", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(at));
// The one sentence over the sheet.
function headline(sheet) {
  const t = sheet.sections[0].lines.find(l => l.key === "total");
  if (!t || t.old == null) return "There is nothing to compare yet.";
  if (!t.diff) return sheet.state === "differences" ? "Total giving ties to the cent. A line below it differs, and each difference is named."
    : "Every line ties to the cent.";
  const parts = `Your old system says ${usd(t.old)}. Steward says ${usd(t.steward)}. The difference, In Steward minus your old system, is ${signed(t.diff, "money")}`;
  return t.unexplained ? `${parts}, and ${usd(Math.abs(t.unexplained))} of it is not explained.` : `${parts}, and every cent of it is named below.`;
}
const signerPlain = s => `${s.signer_name}, ${s.signer_title}`;
module.exports = { usd, signed, DIFF_SENTENCE, amount, STATES, day, dayYear, stamp, headline, signerPlain };
