// shared/importGiftRules.js · IMPORT-13. A MESSY MIGRATION LANDS RIGHT, NOT JUST CLOSE.
//
// From the 27 Nov import gauntlet (a real migration run in order on staging,
// graded against a key built without the import code), the rules the one
// reader (shared/sheetRead.js) asks of each row, beside IMPORT-11's four
// checks (shared/importRowChecks.js):
//
//   · A gift ID is one gift inside a file. "ST-001" twice is one gift; the
//     second row is listed by line and set aside (item 1). Across files the
//     server checks the org's gifts (server/imports/knownGifts.js).
//   · An unreadable date is never silent (item 3). A blank date is an undated
//     gift, as IMPORT-4 decided; a date Steward cannot read ("next Friday",
//     "not a date") is set aside by default, listed with its words, and
//     "Import them undated" is one click (answers.unreadableDates = "undated").
//   · A total line is never a person (item 5). "TOTAL CONTACTS: 3" on a list
//     of people, with no email, phone or address, is set aside as a total.
//   · A row with an email and no name asks once (item 5): "3 people have only
//     an email. Use the email as their name, or set them aside?" Set aside is
//     the default (answers.emailOnly = "name" uses the email).
// Pure, and the same in the browser and on the server.
import { isTotalLabel } from "./totalRows.js";

const s = v => (v == null ? "" : String(v)).replace(/\s+/g, " ").trim();
const plural = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const fmt$ = c => (c < 0 ? "-$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const unreadableDateReason = words => `a date Steward couldn't read ("${s(words).slice(0, 40)}")`;
// TYPES-1: the real cause, when it is one: a row with more or fewer cells than the header reads shifted, so its
// name landed in another column (a comma inside an unquoted name or address is the usual one)
export const EMAIL_ONLY_REASON = (email, shift = null) => shift
  ? `only an email (${email}), no name: this row has ${shift.cells} cells where the header has ${shift.header}, so its columns read shifted (look for a comma inside a name or address that is not in quotes)`
  : `only an email (${email}), no name`;
// FIX-152: two people in the file share the email, so a row with nothing else could be either's
export const EMAIL_SHARED_REASON = names => `only an email, and ${names.length} people in this file share it: ${names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`}`;
export const REFUND_UNMATCHED = cents => `a refund with no gift to match (${fmt$(cents)})`;

// One per understand() call: the first line each gift ID was on. The same ID on
// the same person, amount and date is the same gift; the same ID with another
// amount or fund is a split designation (Bloomerang writes each fund's part as a
// line under one Transaction Number), so it lands, without the ID ({ split }).
export function giftIdOnce() {
  const seen = new Map();
  return {
    check({ giftId, key = giftId, sheet, line, cents, date, who, email = "", fund = "" }) {
      const id = s(giftId);
      if (!id) return null;
      const k = s(key).toLowerCase();   // FIX-112: two sponsors can number a grant alike, so the key says whose it is
      const first = seen.get(k);
      if (!first) { seen.set(k, { sheet, line, cents, date, who, email, fund: s(fund).toLowerCase() }); return null; }
      // a $100 split $50 / $50 across two funds is two lines of one ID with the same amount: the fund tells them apart
      if (first.cents !== cents || String(first.date || "") !== String(date || "") || (first.who !== who && !(email && first.email === email)) || first.fund !== s(fund).toLowerCase()) return { split: true };
      const where = first.sheet === sheet ? `row ${first.line}` : `${first.sheet} row ${first.line}`;
      return { reason: `gift ID ${id} is already on ${where} of this file, so it is one gift`, repeatOf: first.line, repeatId: id };
    },
  };
}

// A column that names the gift itself (Gift ID, Transaction Number, Opportunity ID), never a check or receipt
// number, which two people can share: only it makes "one gift per ID", in a file and against the org.
export function isGiftIdHeader(header) {
  const h = s(header).toLowerCase();
  return !!h && !/check|cheque|receipt|\bref|reference|batch|deposit/.test(h) && /\b(id|number|no|#)\b|_id$|^id$/.test(h);
}

// "TOTAL CONTACTS: 3", "Total", "Grand total: 20" in a name's place, with no
// way to reach anyone on the row, is the list's own count, never a person.
export function isTotalPersonRow({ nameText, contact = [] }) {
  const t = s(nameText);
  // FIX-71: a count in the phone column ("Grand total", 3) is no way to reach anyone; an email, a phone or a street is
  const reaches = v => /@/.test(s(v)) || s(v).replace(/\D/g, "").length >= 7 || /[a-z]{2}/i.test(s(v));
  if (!t || contact.some(reaches)) return false;
  if (/^all\s+(donors?|people|contacts?|records?|households?|members?)\s*:?\s*\d*$/i.test(t)) return true;
  return isTotalLabel(t) || (/^(grand\s+)?totals?\b/i.test(t) && /[:\d]/.test(t) && t.split(/\s+/).length <= 4);
}

// The preview's two questions, each asked once for the file.
export function unreadableDateQuestion({ aside, gifts, answers = {} }) {
  const rows = [...aside.filter(a => a.unreadableDate), ...gifts.filter(g => g.unreadableDate)];
  if (!rows.length) return null;
  const distinct = [...new Set(rows.map(r => r.unreadableDate || ""))];
  const words = distinct.slice(0, 4).map(w => `'${w}'`).join(", ");
  const chosen = answers.unreadableDates === "undated" || answers.unreadableDates === "aside";
  return { id: "unreadableDates", kind: "unreadableDates", optional: true, default: "aside", answer: chosen ? answers.unreadableDates : "aside", chosen,
    count: rows.length, cents: rows.reduce((n, r) => n + (r.cents || 0), 0),
    rows: rows.slice(0, 50).map(r => ({ sheet: r.sheet, line: r.line, who: r.who || null, words: r.unreadableDate, cents: r.cents ?? null })),
    text: `${plural(rows.length, "gift has a date", "gifts have dates")} Steward couldn't read: ${words}${distinct.length > 4 ? " …" : ""}`,
    hint: "Set aside, they are listed on the receipt and nothing is written. Imported undated, each is marked No date and counts in no dated figure (this year, last year, LYBUNT) until it has one.",
    options: [{ key: "aside", label: "Set them aside" }, { key: "undated", label: "Import them undated" }] };
}
export function emailOnlyQuestion({ aside, answers = {}, emailOnlyUsed = [] }) {
  const rows = [...aside.filter(a => a.emailOnly), ...emailOnlyUsed];
  if (!rows.length) return null;
  const chosen = answers.emailOnly === "name" || answers.emailOnly === "aside";
  return { id: "emailOnly", kind: "emailOnly", optional: true, default: "aside", answer: chosen ? answers.emailOnly : "aside", chosen, count: rows.length,
    rows: rows.slice(0, 50).map(r => ({ sheet: r.sheet, line: r.line, email: r.emailOnly || r.email, cents: r.cents ?? null })),
    text: `${plural(rows.length, "person has", "people have")} only an email. Use the email as their name, or set them aside?`,
    options: [{ key: "aside", label: "Set them aside" }, { key: "name", label: "Use the email as their name" }] };
}

// The receipt's and the check page's own line for the unreadable dates.
export function unreadableList({ aside, gifts }) {
  const rows = [...aside.filter(a => a.unreadableDate).map(r => ({ ...r, imported: false })), ...gifts.filter(g => g.unreadableDate).map(r => ({ ...r, imported: true }))];
  if (!rows.length) return null;
  const imported = rows.some(r => r.imported);
  return { count: rows.length, imported, cents: rows.reduce((n, r) => n + (r.cents || 0), 0),
    rows: rows.map(r => ({ sheet: r.sheet, line: r.line, who: r.who || null, words: r.unreadableDate, cents: r.cents ?? null, imported: r.imported })),
    sentence: `${plural(rows.length, "gift had a date", "gifts had dates")} Steward couldn't read (${[...new Set(rows.map(r => `'${r.unreadableDate}'`))].slice(0, 4).join(", ")}): ${imported ? "imported undated" : "set aside"}.` };
}

// The workbook screen's two stops (item 2). Before the write: a sheet whose
// equation reads UNBALANCED holds Import, named in the headline. After it:
// what we showed you against what was written, the figure that differs said
// first ("Not finished: we showed you 1 pledge and 0 were written"), never fine print.
export function workbookUnbalanced(sub = {}) {
  const out = [], p = sub.people, n = x => Number(x || 0).toLocaleString("en-US");
  if (p) {   // FIX-194: a row of the People sheet is a person, a second row of one, or set aside; the people only other sheets name are counted beside it
    const placed = p.fromSheet + p.folded + p.setAside, people = p.fromSheet + p.added.length;
    if (p.rows !== placed) out.push({ sheet: p.sheet, sentence: `${p.sheet} has ${n(p.rows)} rows, and Steward placed ${n(placed)}` });
    if ((sub.totals || {}).donors !== people) out.push({ sheet: p.sheet, sentence: `Steward would add ${n((sub.totals || {}).donors)} people, and your sheets name ${n(people)}` });
  }
  for (const ps of (sub.reconciliation || {}).perSheet || []) if (!ps.balanced)
    out.push({ sheet: ps.sheet, sentence: `${ps.sheet} has ${n(ps.rowsInFile)} rows, and Steward placed ${n(ps.imported + ps.refused + ps.routed)}` });
  return out;
}
export const unbalancedSentence = list => `Not imported, and nothing was saved. ${list.map(x => x.sentence).join(". ")}. This is a fault in Steward, not in your file.`;
export function receiptDiffHeadline(mismatches = [], fmtVal = (c, v) => String(v)) {
  if (!mismatches.length) return null;
  return `Not finished: what we showed you and what was written differ. ${mismatches.map(c => `${c.label}: we showed you ${fmtVal(c, c.shown)}, and ${fmtVal(c, c.written)} ${Number(c.written) === 1 ? "was" : "were"} written`).join(". ")}. Undo puts everything back.`;
}

// The flags a note's own words carry (HONOR-1: asked as one grouped question per flag, ticked by
// default, in shared/importPersonFlags.js; IMPORT-13 listed them unticked and set nothing).
const NOTE_FLAG_RES = [
  ["deceased", /\b(deceased|passed away|died)\b/i],
  ["doNotContact", /\b(do not|don'?t|no)\s+contact\b|\bnot to be contacted\b/i],
  ["doNotSolicit", /\b(do not|don'?t)\s+solicit\b|\bno (more )?(solicitations?|appeals|asks)\b|\b(do not|don'?t)\s+ask(\s+(her|him|them|us|me))?(\s+(again|for\s+((a|any|more)\s+)*(money|gifts?|donations?|contributions?))\b|\s*($|[.;!]))/i],
  ["doNotMail", /\b(no (more )?mail|stop (the )?mail|do not mail|don'?t mail)\b/i],
  ["doNotEmail", /\b(no (more )?e-?mails?|do not e-?mail|don'?t e-?mail|unsubscrib\w*)\b/i],
];
export function noteFlagsOf(text) { const t = String(text || "").replace(/[\u2018\u2019]/g, "'"); return NOTE_FLAG_RES.filter(([, re]) => re.test(t)).map(([k]) => k); }
