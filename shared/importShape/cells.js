// shared/importShape/cells.js · cells: dates, money, emails and the matching name, with each column's convention.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.
import AMOUNT from "../numbers/amount.js";
import { normalizeName } from "./headers.js";

const numlike = v => {
  if (v === null || v === undefined || v === "") return false;
  return !isNaN(parseFloat(String(v).replace(/[$,\s]/g, "")));
};

// ── Cell normalizers (moved here from Donors.jsx, BUILD-58 Part 2, so the
// pure gift-ledger builder below can use them and the Node suite can test the
// whole pipeline) ───────────────────────────────────────────────────────────
// BUILD-77 Part 2 — EXPLICIT formats only, and NO fallback of any kind.
// The old version ended in `new Date(s)` — the native parser — which is
// PLATFORM-DEPENDENT: Chrome refused "03-16-2020" (so the caller's
// `|| today` fallback stamped the gift with today's UTC date and un-drifted
// the donor) while Node parsed it fine, so no server-side test could ever
// see the browser's failure. A gift with an unparseable date is an ERROR
// with its line number, never a gift dated today.
//
// Supported (the messy-file nine, each matched explicitly):
//   m/d/yyyy · m/d/yy · mm-dd-yyyy · yyyy-mm-dd · yyyy/mm/dd ·
//   "March 4, 2024" · "14 February 2024" · dd-Mon-yy (and dd-Mon-yyyy) ·
//   bare Excel serials (5-digit int, epoch 1899-12-30) · "Mar 2024" (day 1)
// Ambiguous two-digit years resolve to the PAST: 5/12/99 is 1999, never
// 2099 (pivot on the current year — a 2-digit year later than "now" is the
// previous century). Calendar-validated: 2/30 and 13/1 are errors, not
// best-effort guesses.
const MONTH_NUM = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function validCivil(y, m, d) {
  if (m < 1 || m > 12 || d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const max = m === 2 && leap ? 29 : DAYS_IN_MONTH[m - 1];
  return d <= max && y >= 1900 && y <= 2100;
}
function pivotYear2(yy, currentYear) {
  // resolve to the past: the latest century that keeps the year ≤ current
  const cc = Math.floor(currentYear / 100) * 100;
  const y = cc + yy;
  return y > currentYear ? y - 100 : y;
}
const civil = (y, m, d) => validCivil(y, m, d)
  ? { value: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`, warn: null }
  : null;
// BUILD-80 Part 2 — normalizeDate grows opts.dayFirst (the COLUMN's slash
// convention, decided by inferDateConvention's evidence, never per cell) and
// the real-world formats the v2 report refused 1,211 rows over: ISO datetimes
// with a Z (civil date is the DATE PART — the BUILD-75 seam says a gift date
// never timezone-converts, so 2025-06-13T03:00:00Z is 13 June, not 12),
// compact 20240315, dotted 2024.03.15, ordinal "March 15th, 2024", and a
// trailing " 0:00" time on slash dates. Excel epoch artifacts (12/31/1899,
// 1/1/1900 and serials 0/1) are refused BY NAME: they are how a spreadsheet
// says "no date", never a gift date.
export function normalizeDate(val, opts = {}) {
  const currentYear = opts.currentYear || new Date().getFullYear();
  const dayFirst = !!opts.dayFirst;
  if (val === null || val === undefined || val === "") return { value: null, warn: null };
  if (val instanceof Date) {
    return isNaN(val) ? { value: null, warn: "invalid date" } : { value: val.toISOString().split("T")[0], warn: null };
  }
  let s = String(val).trim();
  if (!s) return { value: null, warn: null };
  let m, r;
  // trailing time-of-day on any format ("5/3/23 0:00", "2024-03-15 14:30:00")
  s = s.replace(/[T ]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|[APap]\.?[Mm]\.?)?$/, "");
  // Excel epoch artifacts — a spreadsheet's zero, not a gift date
  if (/^(12\/31\/1899|31\/12\/1899|0?1\/0?1\/1900|1900-01-01|1899-12-3[01])$/.test(s)) {
    return { value: null, warn: `'${String(val).trim()}' is the Excel epoch — a spreadsheet's blank, not a gift date` };
  }
  // compact yyyymmdd
  if (m = s.match(/^(\d{4})(\d{2})(\d{2})$/)) {
    if (+m[1] >= 1900 && +m[1] <= 2100 && (r = civil(+m[1], +m[2], +m[3]))) return r;
    return { value: null, warn: `couldn't parse date '${s}'` };
  }
  // dotted yyyy.mm.dd
  if (m = s.match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})$/)) {
    if (r = civil(+m[1], +m[2], +m[3])) return r;
    return { value: null, warn: `not a real calendar date '${s}'` };
  }
  if (m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/)) return civil(+m[3], +m[2], +m[1]) || { value: null, warn: `not a real calendar date '${s}'` };   // IMPORT-14: 15.03.2026 is day first
  // Excel serial — 5-digit day count from 1899-12-30 (Lotus epoch, bug and all)
  if (/^\d{5}$/.test(s)) {
    const n = parseInt(s, 10);
    if (n >= 10000 && n < 60000) {
      const d = new Date(Date.UTC(1899, 11, 30) + n * 86400000);
      return { value: d.toISOString().split("T")[0], warn: null };
    }
    return { value: null, warn: `couldn't parse date '${s}'` };
  }
  // yyyy-mm-dd / yyyy/mm/dd
  if (m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/)) {
    if (r = civil(+m[1], +m[2], +m[3])) return r;
    return { value: null, warn: `not a real calendar date '${s}'` };
  }
  // m/d/yyyy and mm-dd-yyyy — or d/m/yyyy when the COLUMN said day-first.
  // No per-cell fallback in either direction: under the wrong convention an
  // impossible month is an ERROR, which is exactly the evidence the column
  // scan counts. Refusing 828 rows and silently misdating 688 more is the
  // worst outcome, and it is what a per-cell parser produces.
  if (m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/)) {
    if (r = dayFirst ? civil(+m[3], +m[2], +m[1]) : civil(+m[3], +m[1], +m[2])) return r;
    return { value: null, warn: `not a real calendar date '${s}'` };
  }
  // m/d/yy (or d/m/yy day-first) — two-digit year pivots to the past
  if (m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2})$/)) {
    const y2 = pivotYear2(+m[3], currentYear);
    if (r = dayFirst ? civil(y2, +m[2], +m[1]) : civil(y2, +m[1], +m[2])) return r;
    return { value: null, warn: `not a real calendar date '${s}'` };
  }
  // dd-Mon-yy / dd-Mon-yyyy ("4-Mar-24")
  if (m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s](\d{2}|\d{4})$/)) {
    const mon = MONTH_NUM[m[2].toLowerCase()];
    const y = m[3].length === 2 ? pivotYear2(+m[3], currentYear) : +m[3];
    if (mon && (r = civil(y, mon, +m[1]))) return r;
    return { value: null, warn: `couldn't parse date '${s}'` };
  }
  // "March 4, 2024" / "Mar 4 2024" / "March 15th, 2024" (ordinal suffix)
  if (m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/)) {
    const mon = MONTH_NUM[m[1].toLowerCase()];
    if (mon && (r = civil(+m[3], mon, +m[2]))) return r;
    return { value: null, warn: `couldn't parse date '${s}'` };
  }
  // "14 February 2024"
  if (m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})$/)) {
    const mon = MONTH_NUM[m[2].toLowerCase()];
    if (mon && (r = civil(+m[3], mon, +m[1]))) return r;
    return { value: null, warn: `couldn't parse date '${s}'` };
  }
  // "Jan 2023" / "January 2023" — first of the month
  if (m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{4})$/)) {
    const mon = MONTH_NUM[m[1].toLowerCase()];
    if (mon && (r = civil(+m[2], mon, 1))) return r;
  }
  return { value: null, warn: `couldn't parse date '${s}'` };
}

// BUILD-80 Part 1 — the CLOSED money grammar. The old parser stripped every
// non-digit and hoped: "2\u00A0000,00" (French-Canadian Excel, non-breaking-
// space thousands + comma decimal) became 200000 — a $2,000 gift imported as
// $200,000, led the thank-you queue, and inflated "In your file" by $1.5M.
// "$1,5000" parsed as 15000, "1e3" as 1000, "500 (pledge)" as 500, "$25O.00"
// as 25, "500.00-" (SAP trailing minus) as POSITIVE 500. Every accepted shape
// is now explicit; everything else is an error with its line number.
//
// Accepted: $1,000.00 · 1,000 · 1000 · 1000.5 · $ 250 · USD 750.00 ·
//   '1000.00 (Excel text apostrophe) · (500.00) · -$500.00 · 500.00-
//   (trailing minus) · CR 500.00 (credit → negative) · 2.5k · 250 dollars ·
//   1.250,00 (dot thousands, comma decimal) · 2\u00A0000,00 / 2 000,00
//   (space thousands) · 2000,00 (bare comma decimal) · trailing tab/space.
// Refused, by design: 1e3 (a scientific-notation amount in a donor file is a
//   spreadsheet accident, not a gift), $1,5000, 500 (pledge), 1,000.00.,
//   bare $, one hundred, 100..00, $25O.00, and any shape not listed above.
//
// `convention` on the result names a non-US shape that was applied
// ("comma-decimal" | "space-thousands") so the summary can say how many
// amounts were read under which convention. opts.convention === "eu" resolves
// the genuinely ambiguous shapes (1.250 with no decimals, 1,000 in an
// all-European column) — never guessed per cell, only applied when the
// COLUMN's evidence says so (inferAmountConvention).
// BUILD-80 Part 2.2 — the DATE column has a convention, decided at the
// column level from impossible-month evidence. Scan every slash/dash-format
// cell: a first component above 12 is impossible as a month (day-first
// evidence); a second component above 12 is impossible as a day-first month
// (month-first evidence). One-sided evidence decides the whole column; both
// sides non-zero means the column genuinely mixes conventions and the mapper
// must ask a human, showing examples; no evidence defaults to US and says so.
export function inferDateConvention(values = []) {
  let slashCells = 0, dayFirstEvidence = 0, monthFirstEvidence = 0;
  const dayFirstExamples = [], monthFirstExamples = [];
  for (const v of values) {
    const s = String(v ?? "").trim().replace(/[T ]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|[APap]\.?[Mm]\.?)?$/, "");
    const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2}|\d{4})$/);
    if (!m) continue;
    // Excel epoch artifacts (12/31/1899, 1/1/1900) are a spreadsheet's blank,
    // not evidence for either convention — normalizeDate refuses them by name.
    if (/^(12[\/\-]31[\/\-]1899|31[\/\-]12[\/\-]1899|0?1[\/\-]0?1[\/\-]1900|00[\/\-]00[\/\-]0000)$/.test(s)) continue;
    slashCells++;
    const first = +m[1], second = +m[2];
    if (first > 12 && second <= 12) { dayFirstEvidence++; if (dayFirstExamples.length < 3) dayFirstExamples.push(s); }
    else if (second > 12 && first <= 12) { monthFirstEvidence++; if (monthFirstExamples.length < 3) monthFirstExamples.push(s); }
  }
  const convention = dayFirstEvidence > 0 && monthFirstEvidence === 0 ? "dmy"
    : monthFirstEvidence > 0 && dayFirstEvidence === 0 ? "mdy"
    : dayFirstEvidence > 0 && monthFirstEvidence > 0 ? "mixed"
    : "default-mdy";
  return { slashCells, dayFirstEvidence, monthFirstEvidence, dayFirstExamples, monthFirstExamples, convention };
}

// MONEY-1 · THE IMPORT'S MONEY GRAMMAR IS THE ONE READER (shared/numbers/amount.js).
// Kept as this shape ({ value: dollars, cents, warn, blank, convention }) for its
// callers; the digits are read there, in integer cents, never here.
export function normalizeMoney(val, opts = {}) {
  const r = AMOUNT.readAmount(val, opts);
  if (r.blank) return { value: null, warn: null, blank: true };
  if (r.cents == null) return { value: null, warn: r.reason };
  const out = { value: r.cents / 100, cents: r.cents, warn: null };
  if (r.convention) out.convention = r.convention;
  return out;
}

// BUILD-80 Part 1.2 — scan an amount COLUMN for its number-format convention
// before parsing it. Evidence, not hope: any cell shaped d.ddd,dd is European;
// any cell with a space (or NBSP) between digit groups is space-thousands; a
// column can carry several conventions at once (two donors pasted from two
// systems into one report) and each cell's own shape decides, so what this
// returns is the EVIDENCE for the summary lines ("12 amounts used a comma
// decimal and were read as such") plus `columnConvention: "eu"` only when the
// comma-decimal evidence is uncontradicted (no US-decimal cell) — that is the
// only case where the ambiguous shapes (1.250 / 1,000) may be read European.
export function inferAmountConvention(values = []) {
  return AMOUNT.conventionOf(values);
}
// MONEY-1: the options a column's cells are read with: European only when the
// column's own amounts show it (shared/numbers/amount.js conventionOf).
export function moneyOptsFor(values = []) {
  return AMOUNT.conventionOf(values).columnConvention === "eu" ? { convention: "eu" } : {};
}

export function normalizeEmail(val) {
  if (!val) return { value: null, warn: null };
  const s = String(val).trim();
  if (!s) return { value: null, warn: null };
  const lower = s.toLowerCase();
  if (!lower.includes("@") || !lower.includes(".") || lower.length < 5)
    return { value: lower, warn: `invalid email '${s}'` };
  return { value: lower, warn: null };
}

// BUILD-80 Part 6.1 — an email is an IDENTITY only when it is a real
// address. "none", "n/a", "unknown", "NO EMAIL", "(none)", "@@", a missing
// TLD, "jane at example dot com" — none of these identify anyone, and two
// people who both wrote "none" are two people. Zero-width characters are
// stripped first (one planted address hides a U+200B).
export function emailIdentity(val) {
  const s = String(val ?? "").replace(/[\u200B-\u200D\uFEFF]/g, "").trim().toLowerCase();
  if (!s) return null;
  if (/^\(?(none|n\/a|na|unknown|no e?-?mail|null|missing|tbd|-)\)?\.?$/i.test(s)) return null;
  // exactly one @, a dot AFTER it, at least one char each side
  const at = s.indexOf("@");
  if (at <= 0 || at !== s.lastIndexOf("@")) return null;
  const domain = s.slice(at + 1);
  if (!/^[^@\s]+\.[a-z]{2,}$/i.test(domain)) return null;
  if (/\s/.test(s)) return null;
  return s;
}

// BUILD-80 Part 6.1 — the MATCHING name: case-folded, punctuation and
// honorifics stripped, "Last, First" already flipped by normalizeName,
// middle initials dropped FOR MATCHING ONLY (display keeps them), and the
// household forms ("Mr. and Mrs. X Y", "The Y Family") reduced to a
// household CANDIDATE against X Y — never an automatic merge.
const HONORIFICS_RE = /^(mr|mrs|ms|miss|dr|rev|revd|fr|sr|prof|hon)\.?\s+/i;
export function matchNameKey(raw) {
  let s = normalizeName(raw) || "";
  if (!s) return { key: "", household: false };
  let household = false;
  let m = s.match(/^the\s+(.+?)\s+family$/i);
  if (m) return { key: m[1].toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ""), household: true, lastOnly: true };
  m = s.match(/^mr\.?\s*(?:and|&)\s*mrs\.?\s+(.+)$/i) || s.match(/^mrs\.?\s*(?:and|&)\s*mr\.?\s+(.+)$/i);
  if (m) { s = m[1]; household = true; }
  while (HONORIFICS_RE.test(s)) s = s.replace(HONORIFICS_RE, "");
  const tokens = s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean)
    .filter((t, i, arr) => !(t.length === 1 && i > 0 && i < arr.length - 1)); // drop middle initials
  return { key: tokens.join(" "), household };
}

// Are two matching names the same person (or a household form of them)?
export function matchNamesCompatible(a, b) {
  if (!a.key || !b.key) return false;
  if (a.key === b.key) return true;
  // surname comparison handles multi-token surnames ("Ó Briain", "van der
  // Berg"): a last-only household form matches when the person's key ENDS
  // WITH it.
  const endsWithKey = (k, suffix) => k.key === suffix || k.key.endsWith(" " + suffix);
  if (a.lastOnly) return endsWithKey(b, a.key);
  if (b.lastOnly) return endsWithKey(a, b.key);
  // BUILD-88a A.7 — A HOUSEHOLD FORM THAT NAMES A PERSON JOINS ONLY THAT
  // PERSON. The old rule was "either side is a household form and the surnames
  // agree", which folded "Mr. and Mrs. Gerald Kane", "Gerald Kane" AND
  // "Marilyn Kane" into ONE record behind their shared family email — a
  // household of two people arriving as one merged person, with both their
  // giving histories on a name only one of them answers to. A couple's record
  // that names Gerald is Gerald's; Marilyn is her own record, and the two are
  // offered as a HOUSEHOLD (identity.householdCandidates), which is a link,
  // not a merge. Only a surname-only household form ("Mr. and Mrs. Kane",
  // "The Kane Family") still matches on the surname alone — it names nobody,
  // so the surname is the whole of what it says.
  const lastOf = k => k.key.split(" ").slice(-1)[0];
  if (a.household || b.household) {
    const hh = a.household ? a : b, other = a.household ? b : a;
    if (hh.key.split(" ").filter(Boolean).length <= 1) return lastOf(hh) === lastOf(other);
    return false;
  }
  return false;
}

// read by the other parts; not one of importShape.js's exports
export { numlike };

// FIX-138. ARE THESE TWO SURELY ONE PERSON? Asked only before "deceased" goes on somebody. matchNamesCompatible above drops titles
// and middle initials, so a file matches generously; that reads "Mr. John Shore" as "Mrs. John Shore". Here a title, a middle initial
// or a Jr. that contradicts means no, and so does a "Mrs." on one side only (she may be written by her husband's name). No means a
// person checks it. Each side is { name, salutation, middleName, suffix }: a title may sit in the name or in a column of its own.
const HE = new Set(["mr"]), SHE = new Set(["mrs", "ms", "miss"]), COUPLE_RE = /\b(?:mr|dr)\.?\s*(?:and|&|\/)\s*(?:mrs|ms|dr)\b/i;
const GENERATION_RE = /[\s,]+(jr|sr|ii|iii|iv|2nd|3rd|4th)\.?$/i, GENERATION = { "2nd": "ii", "3rd": "iii", "4th": "iv" };
export function whoIsNamed({ name, salutation, middleName, suffix } = {}) {
  let s = String(normalizeName(name) || "").trim();
  const titles = new Set(), title = t => { if (t) titles.add(t.toLowerCase().replace(/^revd$/, "rev")); };
  const gen = s.match(GENERATION_RE), genCol = String(suffix || "").trim().match(/^(jr|sr|ii|iii|iv|2nd|3rd|4th)\.?$/i);
  if (gen) s = s.slice(0, gen.index);
  const raw = ((gen || genCol || [])[1] || "").toLowerCase(), key = matchNameKey(s);
  if (!key.household) {
    if (!COUPLE_RE.test(String(salutation || ""))) title((`${String(salutation || "").trim()} `.match(HONORIFICS_RE) || [])[1]);
    for (let m; (m = s.match(HONORIFICS_RE)); s = s.slice(m[0].length)) title(m[1]);
  }
  const words = s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean);
  const middles = words.slice(1, -1).filter(w => w.length === 1);
  const col = String(middleName || "").trim().toLowerCase().replace(/[^\p{L}]/gu, "")[0];
  return { key, titles, middle: middles[0] || col || "", generation: GENERATION[raw] || raw };
}
export function surelySamePerson(a, b) {
  const x = whoIsNamed(a), y = whoIsNamed(b), any = (p, set) => [...p.titles].some(t => set.has(t));
  if (!!x.key.household !== !!y.key.household || !matchNamesCompatible(x.key, y.key)) return false;
  if ((any(x, HE) && any(y, SHE)) || (any(x, SHE) && any(y, HE))) return false;
  if ((x.titles.has("mrs") && !any(y, SHE)) || (y.titles.has("mrs") && !any(x, SHE))) return false;
  // a surname alone names nobody: "Dr. Lark" is "Lark" only when both are written the same way
  if (!x.key.key.includes(" ") && [...x.titles].sort().join() !== [...y.titles].sort().join()) return false;
  return x.generation === y.generation && !(x.middle && y.middle && x.middle !== y.middle);
}
