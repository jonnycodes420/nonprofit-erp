// shared/importShape/headers.js · headers and names: one normaliser, header tokens, the words a money header carries.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.

// Pure, JSX/React-free import-shape detection + transaction grouping — kept in a
// lib (like client/src/lib/money.js) so the Node suite can unit-test it directly
// (tests/import-shape.test.js dynamic-imports it). Donors.jsx imports these so
// there is ONE source of truth for the year-column pattern + the "group a raw
// gift ledger into donors + their individual gifts" logic.
//
// The three shapes a real nonprofit export takes:
//  - aggregate:   one row per donor, with Total Given / Last Gift columns.
//  - transaction: one row per GIFT, donor name/email repeated across many rows.
//  - wide:        one row per donor, with year columns (2022, 2023 Gift, …).

export const YEAR_HDR_PAT = /(19|20)\d{2}|fy[\s_-]?\d{2,4}|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*[\s\-]+(19|20)\d{2}/i;

// B2 (BUILD-26) — normalize a messy imported name for the preview (shown, still
// fully editable before submit). Three safe transforms: collapse whitespace,
// flip a single "Last, First" → "First Last", and re-case a name ONLY when the
// whole string is entirely upper or entirely lower (ELEANOR FITZGERALD →
// Eleanor Fitzgerald); any internal mixed case is preserved verbatim (McKinney,
// O'Brien, van der Berg). Roman-numeral suffixes stay upper. MUST stay in
// lock-step with normalizeName in server.js (tests/name-normalize.test.js parity).
const _ROMAN_SUFFIX = /^(?:i{1,3}|iv|vi{0,3}|ix|xi{0,3}|x)$/i;
const _CORP_SUFFIX = /^(inc|llc|l\.l\.c|llp|ltd|co|corp|company|foundation|fdn|trust|fund|society|assn|association|partners|group|plc|gmbh|nfp)\.?$/i;
const _titleCaseWord = w => _ROMAN_SUFFIX.test(w)
  ? w.toUpperCase()
  : w.toLowerCase().replace(/(^|[’'\-.])([a-zà-ÿ])/g, (m, sep, ch) => sep + ch.toUpperCase());
export function normalizeName(raw) {
  if (raw == null) return raw;
  let s = String(raw).replace(/\s+/g, " ").trim();
  if (!s || /^\S+@\S+$/.test(s)) return s;   // FIX-194: an email used as a name stays as typed
  const parts = s.split(",");
  if (parts.length === 2 && parts[0].trim() && parts[1].trim() && !_CORP_SUFFIX.test(parts[1].trim()))
    s = parts[1].trim() + " " + parts[0].trim();
  const letters = s.replace(/[^A-Za-zÀ-ÿ]/g, "");
  const allUpper = letters && letters === letters.toUpperCase();
  const allLower = letters && letters === letters.toLowerCase();
  if (allUpper || allLower) s = s.replace(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’.\-]*/g, w => _titleCaseWord(w));
  return s;
}

// ── BUILD-84 Part 1 — THE HEADER IS A SEQUENCE OF TOKENS, NOT A STRING ─────
// One place decides what a column header MEANS. Before this build there were
// two: the CSV mapper's `_headerMatchesLabel` (whole-token since the 2026-09-09
// FIX) and the value scanner's `AMOUNT_EXCLUDE_HDR`, a `\b`-anchored regex run
// against the raw header — and `\b` does not fire at an underscore, because
// `_` is a word character. That is how `fiscal_year` slipped past `\byear\b`
// and `zipcode` past `\bzip\b`. Normalising to tokens FIRST removes the whole
// family: separators become spaces, and a match is a whole token or nothing.
//
// This is the same boundary rule as BUILD-82's "Unnamed: 31" and the mapper
// FIX's `contact_confidence`; see audit/BUILD-84-FINDINGS.md §census.
export function normalizeHeader(h) {
  return String(h ?? "").toLowerCase()
    .replace(/[?_.:#/\\|()\[\]{}"'’,+*&%$@!-]+/g, " ")
    .replace(/\s+/g, " ").trim();
}
export function headerTokens(h) {
  const n = normalizeHeader(h);
  return n ? n.split(" ") : [];
}

// Words that turn a SUBJECT into a MEASUREMENT ABOUT the subject. "Email
// Address" is still an email; "contact confidence" is not a contact, "region
// code" is not a region, and "drive min from wilmore" is not money.
//
// This list started life in Donors.jsx for `guessField` header matching (the
// 2026-09-09 mapper FIX) and was left out of the value scanner, which is the
// P0-1 defect. It lives here now and BOTH callers read it. Extended by the
// BUILD-84 spec with the units and identifiers a numeric column carries when
// it is a measurement rather than money.
export const MEASUREMENT_QUALIFIERS = new Set([
  // the mapper FIX's original list
  "code", "codes", "confidence", "score", "scores", "estimate", "estimated", "band", "tier",
  "rank", "rating", "index", "level", "pref", "prefs", "preference", "indicator", "propensity",
  "affinity", "eligible", "eligibility", "hours", "history", "key", "flag", "bucket", "segment",
  "percentile", "decile", "grade", "quality", "match", "vendor", "source",
  // BUILD-84 — units, ratios and identifiers
  "min", "mins", "minute", "minutes", "hour", "hr", "hrs", "day", "days", "week", "weeks",
  "month", "months", "mile", "miles", "mi", "km", "count", "counts", "qty", "quantity", "num",
  "pct", "percent", "percentage", "rate", "ratio", "avg", "average", "median",
  "year", "years", "yr", "yrs", "fy", "age", "zip", "zipcode", "zipcodes", "postal", "postcode",
  "ein", "id", "ids", "phone", "fax", "ntee", "ssn", "tin", "uuid", "guid",
]);

// headerMatchesLabel(header, label) — a label matches only as the WHOLE
// normalised header, a trailing word-run, or a leading word-run whose
// remainder is not a qualifier. Moved here from Donors.jsx so the workbook
// mapper, the CSV mapper and the scanner cannot drift apart.
export function headerMatchesLabel(header, label) {
  const hw = headerTokens(header), lw = headerTokens(label);
  if (!hw.length || !lw.length) return false;
  const h = hw.join(" "), l = lw.join(" ");
  if (h === l) return true;
  if (lw.length >= hw.length) return false;
  // TRAILING run: "contact name" is a name, "primary donor name" is a donor name.
  if (hw.slice(-lw.length).join(" ") === l) return true;
  // LEADING run: only when what follows is not a qualifier — "email address"
  // is an email, "region code" is not a region.
  if (hw.slice(0, lw.length).join(" ") === l)
    return !hw.slice(lw.length).some(w => MEASUREMENT_QUALIFIERS.has(w));
  return false;
}

// The words that make a header a claim about MONEY. The BUILD-84 spec's list,
// plus the plural/abbreviated spellings the same headers take in the wild
// (`contrib_lost_yoy` is a contribution column and must pass).
export const MONEY_WORDS = new Set([
  "amount", "amt", "amounts",
  "gift", "gifts", "donation", "donations", "donated",
  "contribution", "contributions", "contrib", "contribs",
  "revenue", "revenues",
  "total", "totals", "subtotal",
  "balance", "balances",
  "pledge", "pledges", "pledged",
  "paid", "payment", "payments",
  "deficit", "surplus",
  "expense", "expenses", "cost", "costs",
  "fee", "fees",
  "dollars", "usd", "giving", "raised", "income",
]);

// BUILD-84 census — containment with boundaries lives in shared/textMatch.js
// (its header carries the whole account of the class). Re-exported here so the
// import layer's callers have one place to reach for it.
export { tokenizeText, containsTokenRun, eitherContainsTokenRun, findLeaf,
         numericLeafEquals, textLeafContains } from "../textMatch.js";
