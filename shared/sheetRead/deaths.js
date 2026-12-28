// shared/sheetRead/deaths.js · FIX-144. WHO A ROW SAYS HAS DIED.
//
// An import used to mark the donor deceased for "Husband passed away", for "Not deceased, returned mail was a mistake", for a
// husband's row that shares his wife's email, and both people of a couple whose one row said Yes. Now the reader keeps, for every row,
// what it says about a death and whom it names. settleDeath then decides, once the person is known, and is run again when the server
// has matched them to a record already in Steward: nothing it reads is ever used up, so the second answer never depends on the first.
//   · A note counts only when it says the donor died: noteSaysDonorDied (../importShape/people.js), the one rule.
//   · The mark goes on the person the row names, or on nobody: surelySamePerson (../importShape/cells.js), the one rule. A row for two
//     people names neither.
// Pure: no database. The words a person reads are in server/imports/personMarks.js.
import { noteSaysDonorDied } from "../importShape/people.js";
import { surelySamePerson, matchNameKey } from "../importShape/cells.js";

// "Spouse Notes", "SpNotes", "Family", "In memory of": what is written there is about somebody else
const ABOUT_OTHERS_RE = /\b(?:spouses?|partners?|husbands?|wife|wives|sp|family|families|household|child(?:ren)?|sons?|daughters?|parents?|mothers?|fathers?|siblings?|relatives?|kin|emergency|second(?:ary)?|memor(?:y|ies|ial|ials)|hono[u]?r(?:s|ee|ees)?|tributes?|dedicat\w*|behalf)\b/i;
const headerWords = h => String(h || "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\W]+/g, " ").trim();
export const headerIsAboutOthers = h => ABOUT_OTHERS_RE.test(headerWords(h));

const TITLE_HDR_RE = /^(?:title|prefix|salutation|name prefix|name title|courtesy title|honorific)$/i;
const TITLE_RE = /^\s*(?:mr|mrs|ms|miss|mx|dr|prof|rev|revd|fr|sr|hon)\b\.?/i;
const MIDDLE_HDR_RE = /^middle(?: name| initial)?$|^mi$/i, SUFFIX_HDR_RE = /^(?:name )?suffix$/i;

// The person one row names, as the file wrote it. `who` is readName's answer for this row alone, before it is joined to anybody.
// `two`: "couple" or "family" when the row is about more than one person. `byId`: a row with no name of its own that carries an ID.
export function namedOnRow({ who, rowName, byId = false, cells = [] }) {
  const written = String(rowName || "").trim(), cell = re => { const c = cells.find(x => re.test(headerWords(x.header)) && x.value); return c ? c.value : null; };
  const person = who.kind === "person" || who.kind === "household";
  const people = (who.people || []).map(p => p.name).filter(Boolean);
  // "Tom Shore, Mary Shore" in one cell is two whole names, not "Last, First"
  const halves = written.split(/\s*[,;]\s*/).map(h => h.split(/\s+/)), twoNames = halves.length === 2 && halves.every(h => h.length >= 2) && halves[0].at(-1).toLowerCase() === halves[1].at(-1).toLowerCase();
  const two = /\S\s+family$/i.test(written) ? "family"
    : !person ? null
    : people.length > 1 || who.household || twoNames || /[&+/]|\s(?:and|or)\s/i.test(written) || matchNameKey(written).household ? "couple" : null;
  return { name: written, people: two === "couple" && people.length ? people : [written], salutation: cell(TITLE_HDR_RE), middleName: cell(MIDDLE_HDR_RE), suffix: cell(SUFFIX_HDR_RE), two, byId: !written && byId };
}

// What one row says, kept on the person it was read into. A note that isn't the donor's own death isn't kept here at all (it stays a note).
export function keepDeath(person, named, { header, value, sheet, line, file, fromNote = false }) {
  if (fromNote && (headerIsAboutOthers(header) || !named.people.some(n => noteSaysDonorDied(value, n || person.name)))) return;
  (person.deaths = person.deaths || []).push({ named, header, value: String(value).slice(0, 200), sheet, line, file, fromNote });
}

// Which of those rows put the mark on this person. `here` is the record in Steward they were matched to ({ name, salutation, middleName,
// suffix }), or null for somebody new, who is compared with the first row that named them. -> { column, note } and p.deathHeld, the rows
// that name two people or somebody else.
export function settleDeath(p, here = null) {
  const took = { column: null, note: null };
  p.deathHeld = [];
  const target = here || p.named || { name: p.rawName || p.name }, twoHere = (p.people || []).length > 1;
  // A Title column's "Mrs." beside a record that has no title at all contradicts nothing: Steward never kept a file's titles. A title
  // written in the name itself ("Mrs. John Vale") still counts, because she may be written by her husband's name.
  const untitled = !target.salutation && !TITLE_RE.test(target.name || ""), sameAs = n => surelySamePerson(target, untitled ? { ...n, salutation: null } : n);
  const full = n => [n.salutation, n.name, n.suffix].filter(Boolean).join(" ");
  for (const d of p.deaths || []) {
    const why = d.named.two || (!d.named.byId && (twoHere || !sameAs(d.named)) ? "other" : null);
    const alike = String(target.name).toLowerCase() === d.named.name.toLowerCase();   // then what tells them apart is said: "Mrs. Alice Shore"
    if (why) p.deathHeld.push({ why, here: here ? (alike ? full(here) : here.name) : p.name, name: alike ? full(d.named) : d.named.name, header: d.header, value: d.value, sheet: d.sheet, line: d.line });
    else if (d.fromNote) took.note = took.note || d;
    else took.column = took.column || d;
  }
  return took;
}
