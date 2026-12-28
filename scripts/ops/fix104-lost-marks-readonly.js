#!/usr/bin/env node
// FIX-104 · PEOPLE WHO CAME BACK AFTER THEY WERE DELETED, WITHOUT THE DO-NOT MARKS THEIR OLD RECORD HAD, COUNTED BY ORG.
//
// Until FIX-104 a person marked do not email, put in the Trash and added again by any door but Stripe had no marks. This counts
// the live people like that: made after a deleted record with the same email was deleted, and missing a mark it has.
//
// READ ONLY. The session is set read-only before the SELECT; it never writes and has no --apply. It prints org ids, marks and
// counts: no names and no emails. Some of these marks may have been taken off on purpose, so nobody is changed here.
// It can't count anybody whose old record has already left the Trash for good: nothing remembers their marks.
//
//   DATABASE_URL=… node scripts/ops/fix104-lost-marks-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

const ANYBODY = { do_not_email: "do not email", do_not_contact: "do not contact", do_not_solicit: "do not solicit", do_not_mail: "do not mail", do_not_call: "do not call",
  auto_email_never: "never send automatic email", email_unreachable: "email not reaching them", is_client: "client" };
const lacks = c => `(o.${c} IS TRUE AND n.${c} IS NOT TRUE)`;
const DEAD = `(${lacks("deceased")} AND LOWER(TRIM(o.name)) = LOWER(TRIM(n.name)))`;
// The same records the database's own rule reads (server/db/changes/2026-12-28-fix104.js), a merge's kept record aside.
const SQL = `WITH gone AS MATERIALIZED (
    SELECT d.*, LOWER(TRIM(d.email)) AS e FROM donors d
     WHERE d.deleted_at IS NOT NULL AND d.erased_at IS NULL AND d.staged_import_id IS NULL AND TRIM(COALESCE(d.email, '')) <> ''
       AND (${[...Object.keys(ANYBODY), "deceased"].map(c => `d.${c} IS TRUE`).join(" OR ")})
       AND NOT EXISTS (SELECT 1 FROM deleted_records r WHERE r.org_id = d.org_id AND r.record_id = d.id AND r.table_name = 'donors' AND r.restored_at IS NULL AND (r.row_data ->> '__created') = 'true')
       AND NOT EXISTS (SELECT 1 FROM donor_merges m JOIN donors k ON k.id = m.kept_id AND k.org_id = m.org_id WHERE m.org_id = d.org_id AND m.merged_id = d.id AND m.undone_at IS NULL AND k.erased_at IS NOT NULL))
  SELECT n.org_id, COUNT(DISTINCT n.id)::int AS people, ${Object.keys(ANYBODY).map(c => `COUNT(DISTINCT n.id) FILTER (WHERE ${lacks(c)})::int AS ${c}`).join(", ")}, COUNT(DISTINCT n.id) FILTER (WHERE ${DEAD})::int AS deceased
    FROM gone o JOIN donors n ON n.org_id = o.org_id AND LOWER(TRIM(n.email)) = o.e AND n.id <> o.id
   WHERE n.deleted_at IS NULL AND n.erased_at IS NULL AND n.created_at > o.deleted_at AND (${Object.keys(ANYBODY).map(lacks).join(" OR ")} OR ${DEAD})
   GROUP BY n.org_id ORDER BY n.org_id`;

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const rows = (await c.query(SQL)).rows, words = { ...ANYBODY, deceased: "deceased" };
    console.log("People added again after they were deleted, missing a mark their old record has:");
    for (const r of rows) console.log(`  ${r.org_id}  ${r.people} people (${Object.keys(words).filter(k => r[k]).map(k => `${words[k]} ${r[k]}`).join(", ")})`);
    if (!rows.length) console.log("  none");
    console.log("\nNothing was changed. A mark may have been taken off on purpose, so a person decides each one.");
    console.log("Anybody whose old record has already left the Trash for good can't be counted: nothing remembers their marks.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
