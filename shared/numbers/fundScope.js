// shared/numbers/fundScope.js · SCOPE-1 items 2 and 3. A FUND'S FIGURES NAME THEIR PERIOD, AND A FUND HAS ONE NAME.
//
// Item 2 (waves 127, 131, 192): "Funds Received includes waiting gifts while Reports Gifts by fund is posted scope...
// Received is a fiscal figure while Balance on books is every-year on the same row", and the Calendar Year toggle
// changed nothing on the Funds part. Every figure on a fund card now says its scope (posted, waiting, or both) and its
// period (the year basis to today, or every year), and the figures with a period follow the toggle.
//
// Item 3 (fund findings, section 3): an import that names its funds by code ("GEN", "UNR", "BLDG", "W62") made a fund
// per code, and a code was printed as if it were a name, beside "General Operating" with no word about where it came
// from. An imported code now reads "GEN (from your import)" everywhere a fund is named, with Edit name beside it, and a
// code that is short for another fund's name ("GEN" for "General Operating") is offered as a merge (fundMerge.js).
// Pure: the browser bundles it.
"use strict";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = d => `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;

// The words for a period: the year basis to today. `basis` "fiscal" | "calendar"; dates YYYY-MM-DD.
function periodWords(basis, from, to) {
  const kind = basis === "calendar" ? "calendar year" : "fiscal year";
  return { basis, kind, from, to, label: `${basis === "calendar" ? "Calendar" : "Fiscal"} year to date, ${day(from)} to ${day(to)}`,
    words: `this ${kind} to date (${day(from)} to ${day(to)})` };
}

// The card's line headers: each says posted or waiting, and its period.
function headers(P) {
  const yr = P.basis === "calendar" ? "calendar year" : "fiscal year";
  return {
    received: `Received, posted and waiting, ${yr} to date`,
    balance: "Balance on the books, posted, every year",
    waiting: "Waiting to post, every year",
    inOut: `Posted in and out, ${yr} to date`,
  };
}

function receivedSentence(P) {
  return `Gifts to this fund dated ${P.words}, whether posted to the books or still waiting to post, refunds taken off. Soft and matching credits are never money. Reports' Gifts by fund counts the same gifts for the same dates.`;
}

// ── Item 3: one display name ──────────────────────────────────────────────
const IMPORT_WORDS = "Created by an import";
// A fund an import made from a code: the import's own description, and a name that is a code (capitals and digits,
// no spaces, two to eight characters). "General Operating" from an import is a name, not a code.
function isImportedCode(f) {
  if (!f) return false;
  const name = String(f.name || "").trim();
  return String(f.description || "").trim() === IMPORT_WORDS && /^[A-Z0-9][A-Z0-9_-]{1,7}$/.test(name) && /[A-Z]/.test(name);
}
// The one display name a screen prints for a fund.
function displayName(f) {
  if (!f) return "";
  const name = String(f.name || "").trim();
  return isImportedCode(f) ? `${name} (from your import)` : name;
}

// The same name in SQL, for a report that reads fin_funds `x` directly.
const DISPLAY_NAME_SQL = x => `CASE WHEN TRIM(COALESCE(${x}.description, '')) = '${IMPORT_WORDS}' AND TRIM(${x}.name) ~ '^[A-Z0-9][A-Z0-9_-]{1,7}$' AND TRIM(${x}.name) ~ '[A-Z]' THEN TRIM(${x}.name) || ' (from your import)' ELSE ${x}.name END`;

// "GEN" is short for "General Operating" when its letters appear, in order and starting with the first, in the other
// name's words ("BLDG" in "Building Fund", "UNR" in "Unrestricted"). Only offered as a merge; she confirms each one.
const letters = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
function codeFor(code, name) {
  const c = letters(code), w = letters(name);
  if (c.length < 2 || w.length <= c.length || c[0] !== w[0]) return false;
  let i = 0;
  for (const ch of w) if (ch === c[i]) i++;
  return i === c.length;
}

module.exports = { periodWords, headers, receivedSentence, IMPORT_WORDS, isImportedCode, displayName, DISPLAY_NAME_SQL, codeFor };
