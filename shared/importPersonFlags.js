// shared/importPersonFlags.js · HONOR-1 item 1. WHAT A FILE SAYS ABOUT A PERSON LANDS ON THAT PERSON.
//
// The fleet (30 Nov): "Notes in an import file that a donor is deceased or do-not-contact are silently
// ignored: the deceased donor imports with 'Email them' available and no deceased flag, and the
// do-not-contact donor keeps automatic emails following settings." IMPORT-13 listed such notes and set
// nothing unless she ticked "Mark them as the notes say", which nobody ticks on the way past.
//
// Now each flag a file carries, from a column (Deceased, DNC, Do not mail, No email) or a note's plain
// words ("deceased", "passed away", "do not contact"), is one grouped question, the way an unknown fund
// is asked: "3 people are marked deceased in this file. Mark them deceased in Steward?", ticked by
// default. Yes sets the flag (the write only ever adds one to a person already here); No leaves them as
// they are. A note is never applied silently: it is always on the question, with its row.
// The answer rides the commit as answers["personFlag:<flag>"] = "yes" | "no". IMPORT-13's answers.noteFlags
// still reads: "list" leaves the notes alone, "apply" marks them.
// FIX-144: deceased is asked of the rows that name this person and say they died (./sheetRead/deaths.js), and nothing else.
// Pure: the reader (sheetRead.js) calls personFlagQuestions once, before it counts, and the server (server/imports/personMarks.js)
// asks the deceased one again once it knows who is already in Steward: `only` that flag, `here(p)` the record they matched.
import { noteFlagsOf } from "./importGiftRules.js";
import { settleDeath } from "./sheetRead/deaths.js";

export const PERSON_FLAGS = ["deceased", "doNotContact", "doNotSolicit", "doNotMail", "doNotEmail"];
const WORDS = { deceased: "deceased", doNotContact: "do not contact", doNotSolicit: "do not ask for money", doNotMail: "do not mail", doNotEmail: "do not email" };
const MARK = { deceased: "Mark them deceased", doNotContact: "Mark them Do not contact", doNotSolicit: "Mark them Do not ask for money", doNotMail: "Mark them Do not mail", doNotEmail: "Mark them Do not email" };
const plural = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
// FIX-189: a question about nothing but emails says emails
export const personFlagText = (f, count, onlyEmails) => `${onlyEmails ? plural(count, "email is", "emails are") : plural(count, "person is", "people are")} marked ${WORDS[f]} in this file. ${f === "deceased" ? "Mark them deceased in Steward?" : `Mark them ${WORDS[f].replace(/^do/, "Do")} in Steward?`}`;
export const flagQuestionId = f => `personFlag:${f}`;

// Each person's flags by where they came from, then the questions; the answers are applied to p.comms.
export function personFlagQuestions(peopleList, answers = {}, file = "your file", { only = null, here = () => null, settled = () => false } = {}) {
  const out = [];
  for (const f of only ? [only] : PERSON_FLAGS) {
    const rows = [];
    for (const p of peopleList) {
      let col, note, name = p.name;
      if (f === "deceased") {
        const rec = p.deaths ? here(p) : null, d = p.deaths ? settleDeath(p, rec) : {};
        if (rec) name = rec.name;   // two rows can share one record's email: the one who died is named, not the file's first row
        note = d.note;
        if ((col = d.column)) p.comms.deceased = { header: col.header, value: col.value, sheet: col.sheet, file: col.file };
        else delete p.comms.deceased;
      } else {
        if (p.comms[f] && settled(p.comms[f])) continue;   // FIX-189: a list she has already said yes to
        col = p.comms[f] && !p.comms[f].fromNote ? p.comms[f] : null;
        note = (p.prefNotes || []).find(n => noteFlagsOf(n.value).includes(f));
      }
      if (!col && !note) continue;
      rows.push({ p, name, key: p.key, ...(p.addressOnly ? { address: p.email } : {}), sheet: (note && note.sheet) || (col && col.sheet) || p.firstSheet || null, line: note ? note.line : (col.line || String(p.lines && p.lines[0] || "").split(":")[1] || null),
        header: col ? col.header : note.header, note: note ? note.value.slice(0, 200) : `${col.header}: ${col.value != null ? col.value : "yes"}`, fromNote: !col, flags: [f] });
    }
    if (!rows.length) continue;
    const id = flagQuestionId(f);
    const said = answers[id] === "yes" || answers[id] === "no" ? answers[id] : null;
    // IMPORT-13's own answer still reads for the notes; a column's word stands unless she says no here
    const legacy = answers.noteFlags === "list" ? "no" : answers.noteFlags === "apply" ? "yes" : null;
    const yes = (r) => (said || (r.fromNote ? legacy : null) || "yes") === "yes";
    for (const r of rows) {
      // the timeline line says which note: "Marked deceased. From your import: donors.csv, Sheet1 sheet, "Notes (the note)": passed away"
      if (yes(r)) { if (!r.p.comms[f]) r.p.comms[f] = { header: `${r.header || "Notes"} (the note)`, value: r.note, sheet: r.sheet, file, fromNote: true }; }
      else if (r.p.comms[f]) delete r.p.comms[f];
    }
    out.push({ id, kind: "personFlag", flag: f, optional: true, default: "yes", answer: said || "yes", chosen: !!said, count: rows.length,
      rows: rows.slice(0, 50).map(({ p, ...r }) => r),
      onlyEmails: rows.every(r => r.p.addressOnly), text: personFlagText(f, rows.length, rows.every(r => r.p.addressOnly)),
      hint: f === "deceased" || f === "doNotContact"
        ? "Yes takes them out of every send, campaign and automatic email. An import only ever adds this flag; it never clears one."
        : f === "doNotSolicit"
        ? "Yes keeps them out of emails that ask for a gift. They still get your news, receipts and thank-yous. An import only ever adds this flag; it never clears one."
        : "Yes adds the flag. An import only ever adds it; it never clears one.",
      options: [{ key: "yes", label: MARK[f] }, { key: "no", label: "Leave them as they are" }] });
  }
  return out;
}
