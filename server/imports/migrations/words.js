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
// FIX-77: each line says whether it can be signed, and what fixes it when it can't. A line whose parts can't foot (FIX-71) is
// never signed as if it did: Sign off names it as not signed, on the screen and in the signed copy, with its fix.
function signOf(l, wrongKind, system) {
  if (wrongKind === "rows") return { ok: false, why: l.wrong, fix: "Open the file's check page and settle the rows it set aside, or undo the import and bring the file in again." };
  if (wrongKind) return { ok: false, why: l.wrong, fix: `Choose the report from ${system} that covers these files, change what it counts under Your old system's own reports, or take it off the sheet.` };
  if (l.diff == null) return { ok: true, why: "Can be signed: your old system's report doesn't print this one, so there is nothing to compare." };
  if (!l.diff) return { ok: true, why: "Can be signed: it ties to the cent." };
  if (l.unexplained) { const n = Math.abs(l.unexplained), one = { gifts: "gift", donors: "donor" }[l.kind] || "";
    return { ok: true, why: `Can be signed: ${l.kind === "money" ? `${usd(n)} of it is` : `${n.toLocaleString("en-US")} ${n === 1 ? `${one} is` : `${l.kind} are`}`} not explained, and the signed copy says so.` }; }
  return { ok: true, why: "Can be signed: every part of the difference is named." };
}
// What changed in Steward after the import, in one sentence: apart from the import, never a fault in it.
const sinceImportSentence = n => `${n.toLocaleString("en-US")} ${n === 1 ? "gift" : "gifts"} changed in Steward since the import. The sheet compares what was brought over, so ${n === 1 ? "this moves" : "these move"} no line on it.`;
// FIX-83: why a signed sheet no longer reads as signed.
const changedSentence = ({ files, gone }) => (gone.length ? `${gone.join(" and ")} ${gone.length === 1 ? "was" : "were"} undone after it was signed, so ${gone.length === 1 ? "its" : "their"} gifts left this move.`
  : !files ? "The files or reports on this move changed since it was signed." : "The signed copy counted changes made in Steward after the import. The sheet now compares only what was brought over.");
// Sign off waits only while an import is not finished, or when what was imported doesn't add up to its own files.
const cantSignImport = l => `What you imported doesn't add up to your files yet, so this sheet can't be signed off. ${l.wrong} ${l.sign.fix}`;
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
module.exports = { changedSentence, usd, signed, DIFF_SENTENCE, amount, STATES, day, dayYear, stamp, headline, signOf, sinceImportSentence, cantSignImport, signerPlain };
