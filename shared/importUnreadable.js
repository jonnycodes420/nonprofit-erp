// shared/importUnreadable.js · HONOR-1 item 4. A FILE THAT ISN'T PEOPLE OR GIFTS IS REFUSED IN PLAIN WORDS.
//
// The fleet (30 Nov): "malformed text file stalls safely but is never refused in plain words." A text file
// of sentences, a JSON line or a log reached the reader's "nothing" question ("Which sheet holds your people
// or gifts, and which columns are the names and amounts?"), a mapping screen for a file with nothing to map.
// Now a file with no column Steward can read as a name, an email, an amount or a date gets one sentence and
// no mapping screen. A file that has such a column and still found no table keeps the question: there is
// something there to point at.
// Pure: the reader passes its tables and its own column profiler.
export const NOT_PEOPLE_OR_GIFTS = "This file doesn't have any columns Steward can read as people or gifts.";
export const EMAIL_CELL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i;   // a cell that is only an email address (sheetRead: a row with only an email)
export { personFlagQuestions } from "./importPersonFlags.js";   // sheetRead's one HONOR-1 import line

const HEADER_RE = /^(.*\b)?(name|first|last|surname|donor|constituent|contact|e-?mail|amount|gift|donation|total|paid|date|given|received)(\b.*)?$/i;
const NAME_CELL_RE = /^[A-Z][a-z'’.-]+(\s+(&\s+)?[A-Z][A-Za-z'’.-]+){1,3}$/;

// true when some column of some table reads as a name, an email, an amount or a date
export function hasReadableColumn(tables, profileColumn, ctx = {}) {
  for (const t of tables || []) {
    const header = t.header || [];
    for (let c = 0; c < header.length; c++) {
      if (t.used && !t.used[c]) continue;
      const h = String(header[c] || "").trim();
      if (h.split(/\s+/).length <= 4 && HEADER_RE.test(h)) return true;   // a header, not a sentence that happens to say "name"
      const p = profileColumn(t, c, ctx);
      if (!p.count) continue;
      if (p.email >= 0.5 || p.money >= 0.5 || p.date >= 0.5) return true;
      const vals = (t.body || []).filter(b => b.cells).map(b => String(b.cells[c] == null ? "" : b.cells[c]).trim()).filter(Boolean);
      if (vals.length && vals.filter(v => NAME_CELL_RE.test(v)).length / vals.length >= 0.5) return true;
    }
  }
  return false;
}
