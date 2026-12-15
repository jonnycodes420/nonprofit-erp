// shared/importShape/detect.js · which shape a file is, which sheet is which, and the key that links gifts to donors.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.
import { membershipColumns } from "../membershipImport.js";
import { countLabel } from "../countWords.js";
import { YEAR_HDR_PAT, normalizeHeader } from "./headers.js";
import { numlike } from "./cells.js";

// Column-role probes on header text (deliberately loose — a human can override).
// FIX-10 E — NORMALISE THE HEADER BEFORE MATCHING IT. These five predicates
// are the whole evidence base detectImportShape stands on, and every one of
// them ran its regex over the RAW header. An underscore is a word character,
// so `\bdate\b` does not match `gift_date`, `^gift ?amount` does not match
// `gift_amount`, and `^(first|last)\s*name$` does not match `first_name`.
//
// The cost, on the plainest per-gift export there is:
//
//   first_name,last_name,email,gift_date,gift_amount,gift_channel
//   → "only 1 column recognised — not enough evidence to pick a shape"
//
// One recognised column out of six, on a file where five of them are the
// signals. Snake_case is how a CRM's CSV export actually spells its headers,
// which is the same lesson TRANS-1 learned on `donor_id`. `normalizeHeader`
// already turns `gift_date` into `gift date`, so every predicate reads it.
const isDateHdr   = h => { const s = normalizeHeader(h);
  return /\b(date|when)\b|gift ?date|donation ?date/i.test(s) && !YEAR_HDR_PAT.test(s.replace(/date/ig, "")); };
const isAmountHdr = h => {
  const s = normalizeHeader(h);
  if (YEAR_HDR_PAT.test(s)) return false;
  return /^(amount|gift ?amount|donation ?amount|gift|giving|donation|sum|contribution|paid)\b/i.test(s);
};
const isTotalHdr  = h => { const s = normalizeHeader(h);
  return /^total$/i.test(s) || /(total|lifetime|cumulative)\s*(giv|donat|amount|contrib|raised)/i.test(s); };
const isNameHdr   = h => /^(name|full ?name|donor ?name|donor|contact|constituent)$/i.test(normalizeHeader(h));
// "Donor Email" is the most common real-world gift-export header there is —
// the old ^email$ anchor missed it and Import-both silently fell back to
// LINK BY NAME, splitting donor histories (BUILD-57 §2b finding 2). Accepts
// an optional donor/contact/primary/billing qualifier; still anchored so
// "Emailed Receipt" can never false-positive.
// FIX-10 E — `normalizeHeader` turns "E-mail" into "e mail" (the hyphen is a
// separator like the underscore), so the hyphen alternative has to be a SPACE
// alternative too, or normalising loses a spelling the raw regex caught.
const isEmailHdr  = h => /^(donor|contact|primary|billing)?\s*e[-\s]?mail(\s*address)?$/i.test(normalizeHeader(h));

// detectImportShape(headers, rows) → { shape, yearCols, signals… }
// `rows` is the parsed row objects (keyed by header). Only a sample is scanned.
export function detectImportShape(headers = [], rows = []) {
  const hs = headers.map(h => String(h));
  const sample = rows.slice(0, 50);

  // Year columns that actually carry numeric data in the sample.
  const yearCols = hs
    .filter(h => YEAR_HDR_PAT.test(h) && !/^date$/i.test(h.trim()))
    .filter(col => sample.some(r => numlike(r[col])));

  const hasDateCol  = hs.some(isDateHdr);
  const amountCols  = hs.filter(isAmountHdr).filter(col => sample.some(r => numlike(r[col])));
  const hasAmountCol = amountCols.length > 0;
  const hasTotalCol = hs.some(isTotalHdr);

  // Does the same donor identifier repeat across rows? A ledger of individual
  // gifts repeats the donor; an aggregate/wide file has one row per donor.
  const nameCol  = hs.find(isNameHdr);
  const emailCol = hs.find(isEmailHdr);
  let donorRepeats = false, distinctDonors = 0, keyedRows = 0;
  if (nameCol || emailCol) {
    const seen = new Set();
    for (const r of sample) {
      const key = (emailCol && String(r[emailCol] || "").toLowerCase().trim())
                || (nameCol && String(r[nameCol] || "").toLowerCase().trim()) || "";
      if (!key) continue;
      keyedRows++;
      if (seen.has(key)) donorRepeats = true;
      seen.add(key);
    }
    distinctDonors = seen.size;
  }

  // BUILD-79 Part 2.1 — the RECOGNIZED columns are the evidence a shape
  // decision stands on. When fewer than three columns are recognised at all,
  // shape is UNKNOWN and the mapper asks — it does not pick. "One row per
  // donor" was once chosen for a report export because a wrong header made
  // zero columns recognisable, and 1,111 donors landed with $0 of giving.
  const memberCols = new Set(Object.values(membershipColumns(hs)));
  const recognized = [];
  for (const h of hs) {
    if (isDateHdr(h)) recognized.push({ header: h, as: "gift date" });
    // FIX-10 E — a column is listed AS AMOUNT only when it carries numbers.
    // `gift_channel` starts with "gift", so the header test alone called it
    // money, and the banner then explained the file with a claim about a text
    // column. `amountCols` is the same list the shape decision uses.
    else if (amountCols.includes(h)) recognized.push({ header: h, as: "amount" });
    else if (isAmountHdr(h)) recognized.push({ header: h, as: "possible amount" });
    else if (isTotalHdr(h)) recognized.push({ header: h, as: "lifetime total" });
    else if (isNameHdr(h)) recognized.push({ header: h, as: "donor name" });
    else if (isEmailHdr(h)) recognized.push({ header: h, as: "email" });
    else if (yearCols.includes(h)) recognized.push({ header: h, as: "year column" });
    else if (/^(first|last)\s*name$/i.test(normalizeHeader(h))) recognized.push({ header: h, as: normalizeHeader(h) });
    else if (/^phone(\s*(number|#))?$/i.test(normalizeHeader(h))) recognized.push({ header: h, as: "phone" });
    // BUILD-101 Part 6 — a membership file's level and dates are evidence of
    // ONE ROW PER PERSON: each row is somebody's membership, not a gift.
    else if (memberCols.has(h)) recognized.push({ header: h, as: "membership" });
  }

  let shape, reason;
  if (yearCols.length >= 2 && !hasDateCol) { shape = "wide"; reason = `${yearCols.length} year columns, no gift-date column`; }
  else if (hasAmountCol && hasDateCol && !hasTotalCol) { shape = "transaction"; reason = "amount + gift-date columns, no lifetime-total column"; }
  else if (hasAmountCol && hasDateCol && donorRepeats) { shape = "transaction"; reason = "amount + gift-date columns and the same donor repeats across rows"; }
  else if (yearCols.length >= 2) { shape = "wide"; reason = `${yearCols.length} year columns`; }
  else if (memberCols.size >= 2 && !hasAmountCol && (nameCol || emailCol)) { shape = "aggregate"; reason = "one row per member: a membership level and its dates, no gift amount"; }
  else if (recognized.length < 3) { shape = "unknown"; reason = `only ${countLabel(recognized.length, "column")} recognised — not enough evidence to pick a shape`; }
  else { shape = "aggregate"; reason = "donor-identity and total-style columns, no per-gift date column"; }

  return { shape, reason, recognized, yearCols, hasDateCol, hasAmountCol, hasTotalCol, donorRepeats, distinctDonors, keyedRows, nameCol: nameCol || "", emailCol: emailCol || "" };
}

// BUILD-79 Part 2.2 — the signal totals mode must not ignore: when more than a
// third of the keyed rows in an aggregate ("one row per donor") import collapse
// onto a key already seen IN THE SAME FILE, the file is one row per GIFT and
// the shape is wrong. Returns the evidence; the mapper refuses to proceed.
export function assessAggregateCollapse(rows = [], emailCol = "", nameCol = "") {
  let keyedRows = 0, collapsed = 0;
  const seen = new Set();
  for (const r of rows) {
    const key = (emailCol && String(r[emailCol] || "").toLowerCase().trim())
             || (nameCol && String(r[nameCol] || "").toLowerCase().trim()) || "";
    if (!key) continue;
    keyedRows++;
    if (seen.has(key)) collapsed++;
    else seen.add(key);
  }
  const ratio = keyedRows ? collapsed / keyedRows : 0;
  return { keyedRows, distinct: seen.size, collapsed, ratio, refuse: keyedRows >= 30 && ratio > 1 / 3 };
}

// A short, honest one-line description for the detection banner.
// FIX-10 E — the prod walk read these four off the live import screen. They are
// the import copy the em dash rule names, and every one of them carried one.
export function shapeLabel(shape) {
  if (shape === "transaction") return "individual gifts. We'll build donors and their giving history";
  if (shape === "wide")        return "year-column giving. We'll build donors and a gift per year";
  if (shape === "unknown")     return "we can't tell how this file is shaped. Choose below before importing";
  return "one row per donor. We'll import donors and their totals";
}

// ── "Import both" — a multi-sheet workbook that carries a Donors sheet AND a
// Gift History sheet (the most common real-world CRM export) ────────────────
// The idea: instead of forcing the user to pick one sheet, detect the two roles
// (donor-shaped vs gift-ledger-shaped), link the gift rows to the donor rows by
// a shared key, and import in one pass so a first-timer drops one workbook and
// gets a full CRM. All pure/JSX-free so tests/import-both.test.js can drive it.

// A donor-id column probe (loose — a human can override the match column). Kept
// deliberately conservative: matches "Donor ID", "Constituent ID", "Account #",
// bare "ID"/"PID"/"CID" — but NOT "email"/"paid"/"valid" etc.
const isDonorIdHdr = h => {
  // TRANS-1 — NORMALISE BEFORE MATCHING, the BUILD-84 rule applied where it
  // had not been. This ran `\s*` over the RAW header, so it recognised
  // "Donor ID" and missed "donor_id" -- an underscore is not whitespace --
  // and snake_case is how a CRM's CSV export actually spells its columns.
  // The cost was silent and total: the donor's source id never reached the
  // record, so nothing ever matched on it and a re-import of a file whose
  // e-mail had been corrected created a SECOND person. The browser walk
  // found it; a fixture that spelled the header "Donor ID" never could.
  const s = normalizeHeader(h);
  if (/^(donor|constituent|account|contact|record|supporter|member|customer)\s*(id|no\.?|number|#)$/i.test(s)) return true;
  return /^(id|pid|cid|acct|account)$/i.test(s);
};
export function findDonorIdHdr(headers = []) {
  return headers.map(h => String(h)).find(isDonorIdHdr) || "";
}

// detectWorkbookRoles(sheets) — given the parsed sheets of one workbook
// ([{name, headers, rows, rowCount}]), run detectImportShape on each and pick
// the donor-shaped sheet (aggregate|wide = one row per donor) and the gift-
// ledger sheet (transaction = one row per gift). `isBoth` is true only when a
// DISTINCT donor sheet AND gift sheet are both present — the trigger for the
// "Import both" CTA.
export function detectWorkbookRoles(sheets = []) {
  const roled = sheets.map(s => ({
    name: s.name,
    headers: s.headers || [],
    rows: s.rows || [],
    rowCount: s.rowCount != null ? s.rowCount : (s.rows ? s.rows.length : 0),
    det: detectImportShape(s.headers || [], s.rows || []),
  }));
  const donorSheet = roled.find(s => s.det.shape === "aggregate" || s.det.shape === "wide") || null;
  const giftSheet  = roled.find(s => s !== donorSheet && s.det.shape === "transaction") || null;
  return { roled, donorSheet, giftSheet, isBoth: !!(donorSheet && giftSheet) };
}

// pickMatchKey(donorSheet, giftSheet) — decide which shared column links a gift
// row to its donor, in priority order: email → donor name → donor-id column.
// Returns the chosen key, the resolved columns on each sheet, and every
// available key (so the UI can offer an override dropdown).
export function pickMatchKey(donorSheet, giftSheet) {
  const dEmail = donorSheet?.det?.emailCol || "";
  const dName  = donorSheet?.det?.nameCol  || "";
  const dId    = findDonorIdHdr(donorSheet?.headers || []);
  const gEmail = giftSheet?.det?.emailCol || "";
  const gName  = giftSheet?.det?.nameCol  || "";
  const gId    = findDonorIdHdr(giftSheet?.headers || []);
  const available = [];
  if (dEmail && gEmail) available.push("email");
  if (dName  && gName)  available.push("name");
  if (dId    && gId)    available.push("donorId");
  const key = available[0] || "name"; // name is the universal fallback
  return { key, available, donorEmailCol: dEmail, donorNameCol: dName, donorIdCol: dId, giftEmailCol: gEmail, giftNameCol: gName, giftIdCol: gId };
}

// linkGiftsToDonors(donors, giftItems, matchKey) — the one-pass link.
//  donors:    normalized donor rows from the donor sheet. Each may carry an
//             optional `_donorId` (used only when matchKey==='donorId'); it is
//             stripped from the output. `_stageExplicit` is preserved (the
//             server honors it).
//  giftItems: [{ email, name, donorId, gift:{amount,date,type,campaign,notes} }]
//             — one per gift-ledger row.
//  matchKey:  'email' | 'name' | 'donorId'.
// Returns { donors, gifts:[{...gift, donorIndex}], matchedGifts, unmatchedGifts,
//   newDonors, skippedGifts } — exactly the { donors, gifts } shape
// /donors/import-combined consumes. A gift whose donor isn't in the donor sheet
// is NEVER silently dropped: a minimal donor is created from the gift row
// (deduped by the gift's own email-else-name) so its history survives; only a
// gift row with no gift OR no donor identity at all is counted as skipped.
export function linkGiftsToDonors(donors = [], giftItems = [], matchKey = "email") {
  const norm = v => String(v == null ? "" : v).toLowerCase().trim();
  const donorKey = d => matchKey === "email" ? norm(d.email)
                      : matchKey === "donorId" ? norm(d._donorId)
                      : norm(d.name);
  const giftKey = g => matchKey === "email" ? norm(g.email)
                     : matchKey === "donorId" ? norm(g.donorId)
                     : norm(g.name);

  const outDonors = donors.map(d => { const { _donorId, ...rest } = d; return rest; });
  const idxByKey = new Map();
  donors.forEach((d, i) => { const k = donorKey(d); if (k && !idxByKey.has(k)) idxByKey.set(k, i); });

  const gifts = [];
  const minimalByKey = new Map(); // unmatched donor natural-key → outDonors index
  let matchedGifts = 0, unmatchedGifts = 0, newDonors = 0, skippedGifts = 0;

  for (const item of giftItems) {
    if (!item || !item.gift) { skippedGifts++; continue; }
    const gk = giftKey(item);
    let di = gk ? idxByKey.get(gk) : undefined;
    if (di !== undefined) {
      matchedGifts++;
    } else {
      // Unmatched — create (or reuse) a minimal donor from the gift row.
      const minKey = norm(item.email) || norm(item.name);
      if (!minKey) { skippedGifts++; continue; } // no donor identity → can't attach
      if (minimalByKey.has(minKey)) {
        di = minimalByKey.get(minKey);
      } else {
        di = outDonors.length;
        const md = { name: (item.name || item.email || "Unknown donor"), email: item.email || "", stage: "prospect" };
        if (item.phone) md.phone = item.phone;
        outDonors.push(md);
        minimalByKey.set(minKey, di);
        newDonors++;
      }
      unmatchedGifts++;
    }
    gifts.push({ ...item.gift, donorIndex: di });
  }
  return { donors: outDonors, gifts, matchedGifts, unmatchedGifts, newDonors, skippedGifts };
}
