#!/usr/bin/env node
// FIX-144 · PEOPLE AN IMPORT MARKED DECEASED WHO MAY BE LIVING, COUNTED BY ORG.
//
// From HONOR-1 (Dec 1, 2026) until FIX-144 the everyday import screen marked the donor deceased for "Husband passed away", for a row
// that named somebody else at the same email, and both people of a couple's row. This lists the people still marked deceased where:
//   1. every note that marked them is one FIX-144 wouldn't accept (it isn't the donor's own death), and no column marked them;
//   2. one import marked them and somebody else in their household by the same words, so it may have been one row for two people.
// Left out: anybody a person has marked deceased since, by the dialog or on the record, and imports that were undone.
// 3 is a count only: people already in Steward whom a file's column, or a good note, marked. The file's own name for that row wasn't
// kept, so nothing can say whether the row named somebody else.
//
// READ ONLY. The session is set read-only before the SELECT; it never writes and has no --apply. It prints org ids, counts and record
// ids: no names and no notes. A person opens each record and presses "Undo: they're not deceased" where it is wrong.
//
//   DATABASE_URL=… node scripts/ops/fix144-marked-by-mistake-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { rules, saidInFile } = require("../lib/honor1FlagsSql");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

// One row per timeline line an import wrote when it marked somebody ("Marked deceased. From your import: …").
const SQL = `SELECT i.org_id, i.donor_id, d.name, d.household_id, i.import_id, d.created_import_id IS DISTINCT FROM i.import_id AS was_here,
         i.metadata::jsonb->>'header' AS header, i.metadata::jsonb->>'value' AS value
    FROM interactions i JOIN donors d ON d.id = i.donor_id AND d.org_id = i.org_id
   WHERE i.import_id IS NOT NULL AND i.note LIKE 'Marked deceased. From your import:%'
     AND d.deceased IS TRUE AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.deceased_marked_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM imports m WHERE m.org_id = i.org_id AND m.id = i.import_id AND m.reversed_at IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = d.org_id AND p.donor_id = d.id AND (p.after->>'deceased') = 'true' AND p.created_at > i.created_at + interval '1 minute')
   ORDER BY i.org_id, i.donor_id`;

const OTHER_NOTES = `SELECT d.id, d.name, x.note FROM donors d JOIN LATERAL (
    SELECT g.notes AS note FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id AND g.import_id IS NOT NULL AND g.notes <> ''
    UNION ALL SELECT i.note FROM interactions i WHERE i.org_id = d.org_id AND i.donor_id = d.id AND i.import_id IS NOT NULL AND i.type = 'note' AND i.note LIKE 'From your import%') x ON true
  WHERE d.id = ANY($1)`;

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const { saysDied } = await rules(), NOTE = / \(the note\)$/;
    const rows = (await c.query(SQL)).rows.map(r => {
      const fromNote = NOTE.test(r.header || "");
      return { ...r, good: !fromNote || saysDied(r.header.replace(NOTE, ""), r.value, r.name) };
    });
    const people = new Map(), twins = new Map(), twinKey = r => r.household_id && JSON.stringify([r.org_id, r.import_id, r.household_id, r.header, r.value]);
    for (const r of rows) {
      const k = `${r.org_id}|${r.donor_id}`; if (!people.has(k)) people.set(k, []); people.get(k).push(r);
      if (twinKey(r)) { if (!twins.has(twinKey(r))) twins.set(twinKey(r), new Set()); twins.get(twinKey(r)).add(r.donor_id); }
    }
    // the line kept only the first note with a death in it: another note from the same import may say it properly
    const weak = [...people.values()].filter(ls => !ls.some(r => r.good)).map(([r]) => r.donor_id), alsoSaid = new Set();
    if (weak.length) for (const r of (await c.query(OTHER_NOTES, [weak])).rows) if (saidInFile(r.note).some(s => saysDied(s.header, s.value, r.name))) alsoSaid.add(r.id);
    const orgs = new Map();
    for (const lines of people.values()) {
      const [{ org_id, donor_id }] = lines, good = lines.filter(r => r.good);
      const o = orgs.get(org_id) || { notes: [], couples: [], unknown: 0 }; orgs.set(org_id, o);
      if (!good.length) { if (!alsoSaid.has(donor_id)) o.notes.push(donor_id); }
      else if (good.every(r => twinKey(r) && twins.get(twinKey(r)).size > 1)) o.couples.push(donor_id);
      else if (good.every(r => r.was_here)) o.unknown++;
    }
    let any = false;
    for (const [org, o] of orgs) {
      if (!o.notes.length && !o.couples.length && !o.unknown) continue;
      any = true;
      console.log(org);
      console.log(`  1. marked from a note that isn't about the donor's own death: ${o.notes.length}${o.notes.length ? ` (${o.notes.join(", ")})` : ""}`);
      console.log(`  2. marked together with somebody in their household, by the same words: ${o.couples.length}${o.couples.length ? ` (${o.couples.join(", ")})` : ""}`);
      console.log(`  3. already in Steward when a file marked them, and the name on that row wasn't kept: ${o.unknown}`);
    }
    if (!any) console.log("Nobody.");
    console.log("\nNothing was changed. For 1 and 2 a person opens each record and presses \"Undo: they're not deceased\" where it's wrong.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
