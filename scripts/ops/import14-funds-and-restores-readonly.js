#!/usr/bin/env node
// IMPORT-14 — rows already stored in the shapes round 2 of the import stress test found (27 Nov).
//
// IMPORT-14 stops new ones: a file never creates a fund she did not say yes to,
// and Restore says exactly what comes back (an import's Undo removes the gifts
// its file brought, so a person it made comes back from the trash with none).
// Rows written before stay exactly as they are (nothing changes at deploy). This
// counts them, per org, for Jonathan to decide each with the org:
//   1. funds an import created (its summary's fundsCreated) that hold no gift from
//      outside that import: made by a file, never chosen by a person
//   2. people restored from the trash after an import's Undo had put them there
//      (their trash row says __importUndo and __created), live now, with no gifts:
//      the restore said "back, with their gifts" and their gifts did not come back
//      (the file imported again brings them; a hand restore before IMPORT-14 did not)
// It prints org ids and counts only, never a name, an email or an amount per person.
//
// READ ONLY. The session is set read-only before the SELECTs; it never writes.
//
// Usage:
//   DATABASE_URL=… node scripts/ops/import14-funds-and-restores-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");

const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(2); }

const SQL = {
  funds: `SELECT i.org_id, COUNT(DISTINCT f.id)::int AS funds,
                 COUNT(DISTINCT f.id) FILTER (WHERE NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = f.org_id AND g.fund_id = f.id))::int AS empty
            FROM imports i
            CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(i.summary_json->'fundsCreated') = 'array' THEN i.summary_json->'fundsCreated' ELSE '[]'::jsonb END) AS fc(id)
            JOIN fin_funds f ON f.org_id = i.org_id AND f.id = fc.id
           WHERE NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = f.org_id AND g.fund_id = f.id AND g.import_id IS DISTINCT FROM i.id)
           GROUP BY i.org_id ORDER BY i.org_id`,
  restored: `SELECT r.org_id, COUNT(DISTINCT d.id)::int AS people
               FROM deleted_records r JOIN donors d ON d.org_id = r.org_id AND d.id = r.record_id
              WHERE r.table_name = 'donors' AND r.restored_at IS NOT NULL
                AND (r.row_data ->> '__created') = 'true' AND (r.row_data ->> '__importUndo') IS NOT NULL
                AND d.deleted_at IS NULL
                AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id)
              GROUP BY r.org_id ORDER BY r.org_id`,
};

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const funds = (await c.query(SQL.funds)).rows, back = (await c.query(SQL.restored)).rows;
    console.log("1. Funds an import created, holding no gift from outside that import:");
    for (const r of funds) console.log(`  ${r.org_id}  ${r.funds} fund(s), ${r.empty} with no gifts at all`);
    if (!funds.length) console.log("  none");
    console.log("\n2. People restored from the trash after an import's Undo, live now with no gifts:");
    for (const r of back) console.log(`  ${r.org_id}  ${r.people} person(s)`);
    if (!back.length) console.log("  none");
    console.log("\nNothing was changed. A fund is removed or kept by the org in Settings, Funds; a restored person gets their");
    console.log("gifts back when the org imports the file again (IMPORT-14 matches them by ID and email).");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
