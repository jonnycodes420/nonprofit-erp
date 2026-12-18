// shared/sheetRead/events.js · the event's name, from the file's name or a title row.
//
// SPLIT-5: moved VERBATIM from shared/sheetRead.js, which stays as the index. Nothing in it changed.
import { EVENT_WORD_RE } from "./words.js";
import { s } from "./cells.js";

// Suggested event name from a file name: "Finding Joy Dinner Gifts.xlsx" →
// "Finding Joy Dinner".
export function eventNameFromFile(fileName) {
  // FIX-59: the name keeps its punctuation. A download that wrote an
  // apostrophe as "_" ("Hollow Creek_s") gets it back; "(1)" is a copy's
  // number, never part of the name
  let n = s(fileName).replace(/\.(xlsx|xls|csv|tsv|txt)$/i, "").replace(/\s*\(\d+\)\s*/g, " ").replace(/([A-Za-z])_s\b/g, "$1's").replace(/[_]+/g, " ");
  n = n.replace(/[-]+/g, " ").replace(/\b(gifts?|donations?|pledges?|export|final|copy|v\d+|\(\d+\)|list|sheet|results|totals?|scrubbed|tally|combined|guests?|guest list|rsvps?|attendance|seating|name tags?|invites?|invitations?|workbook)\b/gi, " ").replace(/\s+/g, " ").trim();
  // FIX-55: a row count or an id in the name ("jp dinner 106") is not the event's
  // name; a name with no capitals is a file name, so its short codes go and it
  // reads as a name ("Dinner"), which she can still change
  n = n.replace(/\b(?!(?:19|20)\d\d\b)\d+\b/g, " ").replace(/\s+/g, " ").trim();
  if (n && !/[A-Z]/.test(n)) n = n.split(" ").filter(w => w.length > 2).map(w => w[0].toUpperCase() + w.slice(1)).join(" ");
  if (/^(event|events|file|data|book\d*|sheet\d*)$/i.test(n)) return null;
  return n || null;
}
// The event a title row names: "Finding Joy Dinner · Guest List" → "Finding Joy Dinner".
function eventNameFromTitles(tables) {
  for (const t of tables) for (const ti of t.titles || []) {
    const text = s(ti.text);
    if (!EVENT_WORD_RE.test(text) || text.length > 80) continue;
    const cut = text.split(/\s*[·|:\u2013\u2014-]\s+/)[0].replace(/\b(guest list|rsvp list|seating chart|name tags|invite list|summary|results)\b/gi, "").replace(/\s+/g, " ").trim();
    if (cut) return cut;
  }
  return null;
}

// read by the other parts; not one of sheetRead.js's exports
export { eventNameFromTitles };
