// server/dataHealth/writtenApart.js · FIX-294. WHAT TWO RECORDS' NAMES, AS WRITTEN, SAY ABOUT THEM.
//
// Mr. and Mrs. of one name are two people, and so are a Sr. and a Jr. A record's name is saved without its title, so Data health
// (dataHealth.js) and the assistant's lists (server/atlas/sameName.js) ask here: `says(a, b)` is "two", "ask" or null, the import's
// own reading of how the two names were written (shared/importShape/twoPeople.js).
//
// A merge keeps one record's name, and the other's title still counts: the records of a merge still in force are read too, when they
// are of the same name.
"use strict";
const W = require("../core/asWritten");

// The reading is Imports', so server/imports/titlesReader.js registers it here.
let reading = null;
const register = f => { reading = f; };
const reader = () => { if (!reading) require("../boot/signalReaders"); return reading(); };

// Map: kept id -> the names, as they were, of both records of each merge into it
async function mergedNames(query, orgId) {
  const side = k => ["name", "salutation", "middle_name", "suffix", "file_name_as_written"].map(c => `${k}->>'${c}' AS ${k[0]}_${c}`).join(", ");
  const rows = await query(`SELECT kept_id, merged_id, ${side("kept_before")}, ${side("merged_before")} FROM donor_merges WHERE org_id = ? AND undone_at IS NULL ORDER BY created_at DESC, id`, [orgId]);
  const into = new Map(), of = (r, k) => ({ name: r[`${k}_name`], salutation: r[`${k}_salutation`], middle_name: r[`${k}_middle_name`], suffix: r[`${k}_suffix`], file_name_as_written: r[`${k}_file_name_as_written`] });
  for (const r of rows) into.set(r.kept_id, [...(into.get(r.kept_id) || []), { id: r.merged_id, names: [of(r, "m"), of(r, "k")].filter(x => x.name) }]);
  const out = new Map();
  for (const id of into.keys()) {   // a record merged into one that was merged on
    const names = [], been = new Set([id]), next = [id];
    for (let at; (at = next.shift());) for (const m of into.get(at) || []) if (!been.has(m.id)) { been.add(m.id); next.push(m.id); names.push(...m.names); }
    out.set(id, names);
  }
  return out;
}

// One record's names: what it is called now, then the whole name its file gave. A name somebody corrected still came from "Mrs. Sam",
// and "Reed, Sam Jr." has its suffix after the comma: W.seen, which the import reads too, sets both aside. A file's name that is
// nothing like the record's own is somebody it isn't any more, and is left out.
function namesOf(d) {
  const f = W.filed(d);
  return f && require("./dataHealth").nameRelation(d.name, f.saved) ? [W.seen(d), f] : [W.seen(d)];
}

// says(a, b) for one organization's rows (donors rows with COLS and name). Each row is read once.
async function writtenApart(query, orgId) {
  const [T, merged] = await Promise.all([reader(), mergedNames(query, orgId)]);
  const { nameRelation } = require("./dataHealth"), read = new WeakMap();
  const of = d => {
    if (!read.has(d)) read.set(d, T.writtenAs(W.seen(d), [d, ...(merged.get(d.id) || []).filter(m => nameRelation(d.name, m.name))].flatMap((x, i) => namesOf(x).slice(i ? 0 : 1))));
    return read.get(d);
  };
  const says = (a, b) => T.saysTwo(of(a), of(b));
  says.any = d => { const w = of(d); return w.he || w.she || !!w.generation; };   // does this name say anything at all
  says.merged = d => merged.get(d.id) || [];   // FIX-307: the names merged into this record (mayBeTwo.js keeps those of its own first name)
  return says;
}

// The people among `ids` still on file: [{ id, name, email, and what `says` reads }]
const recordsAmong = (query, orgId, ids) => query(`SELECT id, name, kind, email, salutation, middle_name, suffix, file_name_as_written, created_import_id
  FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND deleted_at IS NULL`, [orgId, ids]);

module.exports = { register, writtenApart, namesOf, recordsAmong };
