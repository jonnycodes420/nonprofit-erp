#!/usr/bin/env node
// FIX-144 · PEOPLE AN IMPORT MARKED DECEASED WHO MAY BE LIVING, COUNTED BY ORG.
//
// From HONOR-1 (Dec 1, 2026) until FIX-144 the everyday import screen marked the donor deceased for "Husband passed away", for a row
// that named somebody else at the same email, and both people of a couple's row. This lists the people still marked deceased where:
//   1. every note that marked them is one FIX-144 wouldn't accept (it may not be the donor's own death), and no column marked them;
//   2. one import marked them and somebody else in their household by the same words, so it may have been one row for two people.
// Left out: anybody a person has marked deceased since, by the dialog or on the record, and imports that were undone.
// 3 is a count only: people a file's column, or a good note, marked, when the row may have named somebody else and its name wasn't kept.
// They were already in Steward; or the import made them from more than one row (two people, one email), as far as its gifts show; or
// it made them with no gift, so how many rows they had can't be told.
//   4. an import marked them and kept no reason at all: both names on a couple's row matched the one record.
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
         (SELECT COUNT(*)::int FROM gifts g WHERE g.org_id = i.org_id AND g.donor_id = i.donor_id AND g.import_id = i.import_id) AS gifts,
         i.metadata::jsonb->>'header' AS header, i.metadata::jsonb->>'value' AS value
    FROM interactions i JOIN donors d ON d.id = i.donor_id AND d.org_id = i.org_id
   WHERE i.import_id IS NOT NULL AND i.note LIKE 'Marked deceased. From your import:%'
     AND d.deceased IS TRUE AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.deceased_marked_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM imports m WHERE m.org_id = i.org_id AND m.id = i.import_id AND m.reversed_at IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = d.org_id AND p.donor_id = d.id AND (p.after->>'deceased') = 'true' AND p.created_at > i.created_at + interval '1 minute')
   ORDER BY i.org_id, i.donor_id`;

// Marked while an import ran, or made by it already marked, and no line says why. import_person_changes names the import (from Dec 27);
// before that person_changes has the change, its time and who ran it.
const NO_REASON = `SELECT DISTINCT d.org_id, d.id FROM donors d JOIN imports m ON m.org_id = d.org_id AND m.reversed_at IS NULL AND m.shape = 'sheet'
   WHERE d.deceased IS TRUE AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.deceased_marked_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM interactions i WHERE i.org_id = d.org_id AND i.donor_id = d.id AND i.import_id IS NOT NULL AND i.note LIKE 'Marked deceased. From your import:%')
     AND (d.created_import_id = m.id
       OR EXISTS (SELECT 1 FROM import_person_changes c WHERE c.org_id = d.org_id AND c.donor_id = d.id AND c.import_id = m.id AND c.after->>'deceased' = 'true')
       OR EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = d.org_id AND p.donor_id = d.id AND p.after->>'deceased' = 'true' AND p.created_by = m.actor_user_id
                   AND p.created_at BETWEEN m.started_at AND COALESCE(m.committed_at, m.started_at) + interval '1 minute'))
     AND NOT EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = d.org_id AND p.donor_id = d.id AND p.after->>'deceased' = 'true'
                      AND p.created_at > COALESCE(m.committed_at, m.started_at) + interval '1 minute')
   ORDER BY d.org_id, d.id`;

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
    const orgs = new Map(), of = id => { if (!orgs.has(id)) orgs.set(id, { notes: [], couples: [], here: 0, rows: 0, noGift: 0, noReason: [] }); return orgs.get(id); };
    for (const r of (await c.query(NO_REASON)).rows) of(r.org_id).noReason.push(r.id);
    for (const lines of people.values()) {
      const [{ org_id, donor_id }] = lines, good = lines.filter(r => r.good), o = of(org_id);
      if (!good.length) { if (!alsoSaid.has(donor_id)) o.notes.push(donor_id); }
      else if (good.every(r => twinKey(r) && twins.get(twinKey(r)).size > 1)) o.couples.push(donor_id);
      else if (good.every(r => r.was_here)) o.here++;
      else if (good.every(r => r.was_here || r.gifts > 1)) o.rows++;
      else if (good.every(r => r.was_here || r.gifts !== 1)) o.noGift++;
    }
    let any = false;
    for (const [org, o] of orgs) {
      const unknown = o.here + o.rows + o.noGift;
      if (!o.notes.length && !o.couples.length && !unknown && !o.noReason.length) continue;
      any = true;
      console.log(org);
      console.log(`  1. marked from a note that may not be about the donor's own death: ${o.notes.length}${o.notes.length ? ` (${o.notes.join(", ")})` : ""}`);
      console.log(`  2. marked together with somebody in their household, by the same words: ${o.couples.length}${o.couples.length ? ` (${o.couples.join(", ")})` : ""}`);
      console.log(`  3. marked by a row that may have named somebody else, and the name on it wasn't kept: ${unknown} (${o.here} already in Steward, ${o.rows} made from more than one row, ${o.noGift} made with no gift to count rows by)`);
      console.log(`  4. marked by an import that kept no reason: ${o.noReason.length}${o.noReason.length ? ` (${o.noReason.join(", ")})` : ""}`);
    }
    if (!any) console.log("Nobody.");
    console.log("\nNothing was changed. For 1, 2 and 4 a person opens each record and presses \"Undo: they're not deceased\" where it's wrong.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
