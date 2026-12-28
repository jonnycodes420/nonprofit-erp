#!/usr/bin/env node
// HONOR-1 · WHAT IMPORTS ALREADY WROTE BEFORE HONOR-1, COUNTED BY ORG (no names).
//
// HONOR-1 makes a file's deceased and do-not-contact words a ticked question, puts a soft credit on the gift Steward
// already holds, and keeps every gift ID past an undo. It stops new bad rows; rows already stored are not changed at
// deploy. This counts, per org:
//   1. live people not marked deceased whose imported note says they died (FIX-144: by the import's own rule, so
//      "Husband passed away" isn't counted);
//   2. live people not marked Do not contact whose imported note says so;
//   3. live spreadsheet imports that set aside a soft credit "for a gift this file does not have" (each may have
//      made its person a $0 contact with no soft credit);
//   4. imports undone before HONOR-1: their gift IDs left no trace and cannot be recovered (the record starts now).
// READ ONLY: the session is read-only before the SELECTs, and there is no --apply. 1 and 2 are repaired, after a
// dry run, by scripts/ops/honor1-repair.js; 3 is re-imported by a person; 4 has nothing to repair.
//
//   DATABASE_URL=… node scripts/ops/honor1-census-readonly.js
// Staging (the main checkout, linked to Railway):
//   railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/honor1-census-readonly.js'
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { DNC_RE, PEOPLE_SQL, peopleTheNotesSayDied } = require("../lib/honor1FlagsSql");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

const byOrg = sql => `SELECT org_id, COUNT(*)::int AS people FROM (${sql}) x GROUP BY org_id ORDER BY org_id`;
const SQL = [
  ["People an import's note calls deceased, not marked deceased", null, []],
  ["People an import's note calls do not contact, not marked Do not contact", byOrg(PEOPLE_SQL("do_not_contact")), [DNC_RE]],
  ["Live spreadsheet imports that set aside a soft credit with no gift in the file", `SELECT i.org_id, COUNT(DISTINCT i.id)::int AS imports, COUNT(*)::int AS rows
      FROM imports i CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(i.summary_json::jsonb->'aside') = 'array' THEN i.summary_json::jsonb->'aside' ELSE '[]'::jsonb END) a
     WHERE i.shape = 'sheet' AND i.reversed_at IS NULL AND (a->>'reason') ~* '^a soft credit .* for a gift this file does not have' GROUP BY i.org_id ORDER BY i.org_id`, []],
  ["Undone imports with no gift ID on record (any IDs they carried left no trace before HONOR-1)", `SELECT i.org_id, COUNT(*)::int AS imports FROM imports i
     WHERE i.reversed_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM import_gift_ids r WHERE r.org_id = i.org_id AND r.import_id = i.id) GROUP BY i.org_id ORDER BY i.org_id`, []],
];

async function diedByOrg(query) {
  const n = new Map(), { mark, shared } = await peopleTheNotesSayDied(query);
  for (const [list, i] of [[mark, 0], [shared, 1]]) for (const r of list) { if (!n.has(r.org_id)) n.set(r.org_id, [0, 0]); n.get(r.org_id)[i]++; }
  return [...n].sort(([a], [b]) => (a < b ? -1 : 1)).map(([org_id, [people, couples]]) => ({ org_id, people, "to check by hand, the row may have been a couple's": couples }));
}

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    let k = 0;
    for (const [label, sql, args] of SQL) {
      const rows = await (sql ? c.query(sql, args).then(r => r.rows) : diedByOrg((q, a) => c.query(q, a))).catch(e => [{ org_id: "(could not read)", n: e.message }]);
      console.log(`${++k}. ${label}:`);
      for (const r of rows) console.log(`  ${r.org_id}  ${Object.entries(r).filter(([x]) => x !== "org_id").map(([x, v]) => `${x} ${v}`).join(", ")}`);
      if (!rows.length) console.log("  none");
    }
    console.log("\nNothing was changed. 1 and 2: scripts/ops/honor1-repair.js (dry run first). 3: undo that import and import it again.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
