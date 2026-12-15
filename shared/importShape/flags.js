// shared/importShape/flags.js · the columns that are a flag, a birthday or a wealth rating, and where every column went.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.

// ── BUILD-58 Part 2 — deceased / do-not-contact flag columns ───────────────
// The single most damaging silent discard the hostile import found: a
// Deceased=Y or Do Not Contact=TRUE column landed the donor as a normal
// solicitable record. These probes are deliberately anchored (no "Deceased
// Spouse Name" false positives); values parse through parseBoolFlag.
const DECEASED_HDR = /^(is\s+)?deceased\??$/i;
// ── BUILD-98 (switch) Part 6 — a wealth screen the old CRM already paid for.
// DonorSearch and iWave write these on a donor row. Steward keeps them AS
// WRITTEN (a capacity is often a range) and never folds them into its own
// wealth score. A plain "Score" or "Rating" is not claimed: it needs a
// vendor or "wealth" in front of it.
// PARITY-3 6a — a birthday column. Month and day are what matter; a year
// rides along when the file has one (shared/birthday.js).
export const BIRTHDAY_HDR = /^(birthday|birth[ _-]*date|date[ _-]*of[ _-]*birth|dob|birthdate|bday)$/;
export const WEALTH_HDR = {
  // WEALTH-1: a bare "Wealth Score" is Steward's own 1 to 5 (WEALTH_SCORE_HDR), not a vendor's.
  rating:   /^((ds|donor ?search|iwave)[ _-]*(rating|score)|wealth[ _-]*rating)$/,
  capacity: /^((ds|donor ?search|iwave|wealth)[ _-]*(estimated[ _-]*)?|estimated[ _-]*|gift[ _-]*)capacity([ _-]*range)?$/,
  date:     /^((ds|donor ?search|iwave|wealth)[ _-]*(screen(ing)?[ _-]*)?|screening[ _-]*)date$/,
};
// WEALTH-1 · STEWARD'S OWN WEALTH SCORE, 1 to 5, from a column she filled in herself.
// Only a whole 1 to 5 is read; anything else in the cell is left unset (never guessed).
export const WEALTH_SCORE_HDR = /^(steward[ _-]*)?wealth[ _-]*(score|rank(ing)?)$/;
export function wealthScoreOf(v) {
  const s = String(v ?? "").trim();
  return /^[1-5](\.0+)?$/.test(s) ? Number(s[0]) : null;
}
export function wealthScreenOf({ rating, capacity, date, headers = [] }) {
  const t = (v, n) => String(v ?? "").trim().slice(0, n);
  const r = t(rating, 64), c = t(capacity, 64), d = t(date, 32);
  if (!r && !c && !d) return null;
  const hs = headers.filter(Boolean).join(" ").toLowerCase();
  const source = /iwave/.test(hs) ? "iWave" : /donor ?search|(^|\s)ds[ _-]/.test(hs) ? "DonorSearch" : "Wealth screening";
  return { source, rating: r || null, capacity: c || null, date: d || null };
}
// BUILD-97 Part 1 — SALESFORCE SPELLS AN OPT-OUT DIFFERENTLY, AND NOTHING HERE
// RECOGNISED IT. NPSP's Contact export carries `Email Opt Out` (the standard
// `HasOptedOutOfEmail` field). This pattern is anchored to the WHOLE header, so
// "Email Opt Out" matched neither `opt(ed)?[\s-]*out` (extra leading word) nor
// any CSV_FIELDS label — it was silently unrecognised, and every donor who had
// asked that organisation to stop emailing them imported as reachable. That is
// the exact class BUILD-58 Part 2 exists to prevent, one spelling wider.
//
// `do not call` is deliberately NOT here: it blocks the PHONE, and folding it
// into a flag that blocks marketing email would silence people who only asked
// not to be rung up.
const DNC_HDR = /^(do\s*not\s*(contact|solicit|mail|email)|dns|dnc|no\s*(contact|solicitation)|opt(ed)?[\s-]*out|email\s*opt[\s-]*out|opt(ed)?[\s-]*out\s*of\s*email|hasoptedoutofemail)\??$/i;
export function detectFlagColumns(headers = []) {
  const hs = headers.map(h => String(h));
  const deceasedCols = hs.filter(h => DECEASED_HDR.test(h.trim()));
  const doNotContactCols = hs.filter(h => DNC_HDR.test(h.trim()));
  return {
    // The first of each stays the answer, so every existing caller is
    // unchanged. The FULL lists are new, because a file can carry two columns
    // that mean the same refusal (NPSP ships `Do Not Contact` AND `Email Opt
    // Out`) and a mapper that reads one of them loses the other's people.
    deceasedCol: deceasedCols[0] || "",
    doNotContactCol: doNotContactCols[0] || "",
    deceasedCols,
    doNotContactCols,
  };
}
export function parseBoolFlag(val) {
  const s = String(val == null ? "" : val).trim().toLowerCase();
  if (!s) return false;
  return ["y", "yes", "true", "t", "1", "x", "deceased", "do not contact", "do not solicit", "dnc", "dns", "checked"].includes(s);
}

// ── BUILD-58 Part 2 — THE CLASS FIX: every column accounted for, by name ───
// classifyColumns(headers, mapping, deliberatelyIgnored) → the import summary
// tells the person who ran it exactly what happened to every column:
//   mapped        — imported, with the field it landed in
//   ignored       — the importer KNOWS the column and chose to skip it
//                   (year columns in Import-both, a consumed match-key column)
//   unrecognized  — nobody knows what this is; it was NOT imported
// A silently-discarded column is now impossible: it shows up in one of the
// three lists or the arithmetic assert in the suite fails.
export function classifyColumns(headers = [], mapping = {}, deliberatelyIgnored = []) {
  const ignoredSet = new Set(deliberatelyIgnored.map(h => String(h)));
  const mapped = [], ignored = [], unrecognized = [];
  for (const h of headers.map(x => String(x))) {
    const field = mapping[h];
    if (field) mapped.push({ header: h, field });
    else if (ignoredSet.has(h)) ignored.push(h);
    else unrecognized.push(h);
  }
  return { mapped, ignored, unrecognized };
}
