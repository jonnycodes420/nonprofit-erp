// scripts/lib/honor1FlagsSql.js · HONOR-1. The one definition of "an imported note says deceased / do not contact",
// read by the census and the repair (Postgres regexes matching shared/importGiftRules.js NOTE_FLAG_RES).
// FIX-144: for deceased the words only find the notes to read. "Husband passed away" has them too, so each note then goes through the
// import's own rule (shared/importShape/people.js noteSaysDonorDied), and only a note that says the donor died counts.
"use strict";
const DECEASED_RE = "\\m(deceased|passed away|died)\\M";
const DNC_RE = "\\m(do not|don'?t|no)\\s+contact\\M|\\mnot to be contacted\\M";
// people (live, not already flagged) whose imported gift note or imported timeline note says it; $1 = the regex.
// An import from HONOR-1 on carries her answer (summary_json.personFlags), and a "no" is hers: those imports are left out.
const BEFORE = alias => `NOT EXISTS (SELECT 1 FROM imports im WHERE im.org_id = ${alias}.org_id AND im.id = ${alias}.import_id AND im.summary_json::jsonb ? 'personFlags')`;
const GIFT_SAYS = `g.org_id = d.org_id AND g.donor_id = d.id AND g.import_id IS NOT NULL AND g.notes ~* $1 AND ${BEFORE("g")}`;
const LINE_SAYS = `i.org_id = d.org_id AND i.donor_id = d.id AND i.import_id IS NOT NULL AND i.type = 'note'
                     AND i.note ~* $1 AND i.note !~ '^(Marked deceased|Do not contact|Check this record)\\. From your import' AND ${BEFORE("i")}`;
const UNMARKED = flag => `d.deleted_at IS NULL AND COALESCE(d.${flag}, false) = false AND d.org_id NOT IN ('org_creo','org_b72demo')`;
const PEOPLE_SQL = flag => `
  SELECT d.org_id, d.id FROM donors d
   WHERE ${UNMARKED(flag)}
     AND (EXISTS (SELECT 1 FROM gifts g WHERE ${GIFT_SAYS}) OR EXISTS (SELECT 1 FROM interactions i WHERE ${LINE_SAYS}))`;
// One row per note, for deceased. `shared`: the same import put them in one household with somebody else, so the row may have been a
// couple's. Somebody a person has already said isn't deceased is never found again.
const NOTES_SQL = `
  SELECT x.*, EXISTS (SELECT 1 FROM households h JOIN donors o ON o.org_id = h.org_id AND o.household_id = h.id AND o.id <> x.id AND o.deleted_at IS NULL
                       WHERE h.org_id = x.org_id AND h.id = x.household_id AND h.import_id = x.import_id) AS shared
    FROM (SELECT d.org_id, d.id, d.name, d.household_id, g.import_id, g.notes AS note FROM donors d JOIN gifts g ON ${GIFT_SAYS} WHERE ${UNMARKED("deceased")}
          UNION ALL SELECT d.org_id, d.id, d.name, d.household_id, i.import_id, i.note FROM donors d JOIN interactions i ON ${LINE_SAYS} WHERE ${UNMARKED("deceased")}) x
   WHERE NOT EXISTS (SELECT 1 FROM deceased_marks m WHERE m.org_id = x.org_id AND m.donor_id = x.id AND m.undone_at IS NOT NULL)
   ORDER BY x.org_id, x.id`;

// What the file said, without the words Steward put around it: "From your import (gifts.csv): Spouse Notes: died 2021; Memo: …"
function saidInFile(note) {
  const text = String(note || "");
  const kept = text.match(/^From your import \([^]*?\): ([^]*)$/), one = text.match(/^From your import of [^]*? \([^()]*, row \d+\): ([^]*)$/);
  if (one) return [{ header: "", value: one[1] }];
  if (!kept) return [{ header: "", value: text }];
  return kept[1].split(/; (?=[^;:]{1,80}: )/).map(p => { const m = p.match(/^([^:]{1,80}): ([^]*)$/); return m ? { header: m[1], value: m[2] } : { header: "", value: p }; });
}
async function rules() {
  const { noteSaysDonorDied, noteSaysNobodyDied } = await import("../../shared/importShape/people.js");
  const { headerIsAboutOthers } = await import("../../shared/sheetRead/deaths.js");
  return { saysNobodyDied: noteSaysNobodyDied, saysDied: (header, value, name) => !headerIsAboutOthers(header) && noteSaysDonorDied(value, name) };
}
// -> { mark, shared, unsure }, each [{ org_id, id }]: whose own note says they died; those whose row may have been a couple's; and those
// with a note about a death that may be somebody else's
async function peopleTheNotesSayDied(query) {
  const { saysDied, saysNobodyDied } = await rules(), mark = new Map(), shared = new Map(), unsure = new Map(), DEATH = /\b(?:deceased|passed away|died)\b/i;
  for (const r of (await query(NOTES_SQL, [DECEASED_RE])).rows) {
    const said = saidInFile(r.note), died = said.some(s => saysDied(s.header, s.value, r.name));
    if (!died && !said.some(s => DEATH.test(s.value) && !saysNobodyDied(s.value))) continue;
    (!died ? unsure : r.shared ? shared : mark).set(`${r.org_id}|${r.id}`, { org_id: r.org_id, id: r.id });
  }
  for (const k of mark.keys()) shared.delete(k);
  for (const k of [...mark.keys(), ...shared.keys()]) unsure.delete(k);
  return { mark: [...mark.values()], shared: [...shared.values()], unsure: [...unsure.values()] };
}
module.exports = { DNC_RE, PEOPLE_SQL, peopleTheNotesSayDied, saidInFile, rules };
