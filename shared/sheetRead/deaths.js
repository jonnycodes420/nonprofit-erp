// shared/sheetRead/deaths.js · FIX-144. WHO A ROW SAYS HAS DIED.
//
// An import used to mark the donor deceased for "Husband passed away", for "Not deceased, returned mail was a mistake", for a
// husband's row that shares his wife's email, and both people of a couple whose one row said Yes. Now the reader keeps, for every row,
// what it says about a death and whom it names. settleDeath then decides, once the person is known, and is run again when the server
// has matched them to a record already in Steward: nothing it reads is ever used up, so the second answer never depends on the first.
//   · A note counts only when it says the donor died: noteSaysDonorDied (../importShape/people.js), the one rule.
//     A note with a death in it that the rule turns down is held for a person to read, never dropped.
//   · The mark goes on the person the row names, or on nobody: surelySamePerson (../importShape/cells.js), the one rule. A row for two
//     people names neither.
// Pure: no database. The words a person reads are in server/imports/personMarks.js.
import { noteSaysDonorDied, noteSaysNobodyDied } from "../importShape/people.js";
import { surelySamePerson, matchNameKey } from "../importShape/cells.js";

// "Spouse Notes", "SpNotes", "Family", "In memory of": what is written there is about somebody else
const ABOUT_OTHERS_RE = /\b(?:spouses?|partners?|husbands?|wife|wives|sp|widow(?:er)?|significant other|family|families|household|child(?:ren)?|sons?|daughters?|parents?|mothers?|fathers?|siblings?|brothers?|sisters?|relatives?|related|relationships?(?! manager)|friends?|kin|emergency|joint|co donor|contact [2-9]|(?:second(?:ary)?|other) (?:contact|donor|person|member|name)|memor(?:y|ies|ial|ials)|hono[u]?r(?:s|ee|ees)?(?! roll)|tributes?|dedicat\w*|behalf)\b/i;
const headerWords = h => String(h || "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([a-z])(\d)/gi, "$1 $2").replace(/[_\W]+/g, " ").trim();
export const headerIsAboutOthers = h => ABOUT_OTHERS_RE.test(headerWords(h));

const TITLE_HDR_RE = /^(?:title|prefix|salutation|name prefix|name title|courtesy title|honorific)$/i;
const TITLE_ONLY_HDR_RE = /^(?:title|prefix|name prefix|name title|courtesy title|honorific)$/i;   // a Salutation is how a letter greets them, not who the row is
const GREETING_HDR_RE = /^(?:salutation|greeting|dear)$/i;   // FIX-307: read only to tell two people at one email apart (oneEmail.js), never for who died
const TITLE_RE = /^\s*(?:mr|mrs|ms|miss|mx|dr|prof|rev|revd|fr|sr|hon)\b\.?/i;
const TWO_TITLES_RE = /^\s*(?:mr|mrs|ms|miss|mx|dr|prof|rev|hon)\b\.?\s*(?:and|&|\+|\/)\s*(?:mr|mrs|ms|miss|mx|dr|prof|rev|hon)\b/i;
// the title alone: "Mrs. Shore", kept as a greeting, is "Mrs."; "Alice" and "Mr. and Mrs. Shore" are no title of hers
export const titleOf = v => { const m = TWO_TITLES_RE.test(v || "") ? null : String(v || "").match(TITLE_RE); return m ? m[0].trim() : null; };
// for this comparison only: "José Núñez" is "Jose Nunez", and "Mary-Ann O'Neil" is "Mary Ann ONeil"
export const fold = v => String(v || "").normalize("NFD").replace(/\p{M}/gu, "").replace(/['\u2018\u2019`]/g, "").replace(/[-\u2010\u2011]/g, " ");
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
  const both = person && cells.find(x => TITLE_ONLY_HDR_RE.test(headerWords(x.header)) && TWO_TITLES_RE.test(x.value || ""));   // Title "Mr. & Mrs.", First "Tom"
  if (both && !two) return { name: written, shown: `${both.value.trim()} ${written}`, people: [written], two: "couple", byId: false };
  return { name: written, people: two === "couple" && people.length ? people : [written], salutation: cell(TITLE_HDR_RE), titleColumn: cell(TITLE_ONLY_HDR_RE), greeted: titleOf((cell(GREETING_HDR_RE) || "").replace(/^\s*dear\s+/i, "")), middleName: cell(MIDDLE_HDR_RE), suffix: cell(SUFFIX_HDR_RE), two, byId: !written && byId };
}

// What one row says, kept on the person it was read into. A note with a death in it that may not be the
// donor's own is kept as `unsure`: it marks nobody, and a person is told to read it.
export function keepDeath(person, named, { header, value, sheet, line, file, fromNote = false }) {
  const unsure = fromNote && (headerIsAboutOthers(header) || !named.people.some(n => noteSaysDonorDied(value, n || person.name)));
  if (unsure && noteSaysNobodyDied(value)) return;
  (person.deaths = person.deaths || []).push({ named, header, value: String(value).slice(0, 200), sheet, line, file, fromNote, unsure });
}

// Which of those rows put the mark on this person. `here` is the record in Steward they were matched to ({ name, salutation, middleName,
// suffix }), or null for somebody new, who is compared with the first row that named them. -> { column, note } and p.deathHeld, the rows
// that name two people or somebody else, and the notes nobody can be sure of.
export function settleDeath(p, here = null) {
  const took = { column: null, note: null };
  p.deathHeld = [];
  const target = here || p.named || { name: p.rawName || p.name }, twoHere = (p.people || []).length > 1;
  // A title kept beside the name on one side only ("Mrs." in a Title column, "Mrs. Shore" as the record's greeting) contradicts nothing.
  // A title written in the name itself ("Mrs. John Vale") still counts, because she may be written by her husband's name.
  const titled = n => !!titleOf(n.salutation) || TITLE_RE.test(n.name || "");
  const side = (n, other) => ({ ...n, name: fold(n.name), salutation: titled(other) ? titleOf(n.salutation) : null });
  // FIX-152: an import before that build kept no title, so a "Mr." row may be her husband's: nobody is marked, and a person looks
  const cantTell = n => !!target.titleUnknown && !n.byId && /^mr\b/i.test(titleOf(n.name) || titleOf(n.salutation) || "");
  const sameAs = n => !cantTell(n) && surelySamePerson(side(target, n), side(n, target));
  const full = n => [TITLE_RE.test(n.name || "") ? null : titleOf(n.salutation), n.name, n.suffix].filter(Boolean).join(" ");
  for (const d of p.deaths || []) {
    const why = d.unsure ? "unsure" : d.named.two || (!d.named.byId && (twoHere || !sameAs(d.named)) ? "other" : null);
    const alike = String(target.name).toLowerCase() === d.named.name.toLowerCase();   // then what tells them apart is said: "Mrs. Alice Shore"
    if (why) p.deathHeld.push({ why, here: here ? (alike ? full(here) : here.name) : p.name, name: d.named.shown || (alike ? full(d.named) : d.named.name), header: d.header, value: d.value, sheet: d.sheet, line: d.line });
    else if (d.fromNote) took.note = took.note || d;
    else took.column = took.column || d;
  }
  return took;
}
