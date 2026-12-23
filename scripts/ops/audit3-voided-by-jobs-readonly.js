#!/usr/bin/env node
// AUDIT-3 · TASKS A BACKGROUND JOB TOOK OUT OF SIGHT BEFORE AUDIT-3, COUNTED BY ORG.
//
// Before AUDIT-3 the unfinished-gift sweep (giftStartSteps) settled a task by VOIDING it in raw SQL
// (voided_reason 'gift_start_settled'): no audit row, no tick_log, and a voided task is in no view and no
// search. That is how a declined card's "Reach out?" task left a person's Today with nothing to say why.
// From AUDIT-3 on the job CLOSES the task with "Closed by Steward (background job: giftStartSteps): …", so
// it shows in Done, and every task a system actor opens is audited by the database.
//
// This lists, per org, the tasks the old sweep voided (and how many were still due today or later when it
// did), and the tasks a system actor opened with no audit row. Ids are counted, never printed with titles.
//
// READ ONLY. The session is set read-only before the SELECTs; it never writes and it has no --apply.
// Putting the old voided tasks into Done is REPAIR-1's decision, not this script's.
//
//   DATABASE_URL=… node scripts/ops/audit3-voided-by-jobs-readonly.js
// Staging (the main checkout, linked to Railway):
//   railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/audit3-voided-by-jobs-readonly.js'
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

const SQL = [
  ["Tasks the unfinished-gift sweep voided out of sight (no audit row)",
   `SELECT org_id, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE due >= LEFT(voided_at::text, 10))::int AS due_when_voided,
           TO_CHAR(MIN(voided_at), 'YYYY-MM-DD') AS first, TO_CHAR(MAX(voided_at), 'YYYY-MM-DD') AS last
      FROM tasks WHERE voided_reason = 'gift_start_settled' GROUP BY org_id ORDER BY org_id`],
  ["Tasks a system actor opened in the last 90 days with no audit row",
   `SELECT t.org_id, COUNT(*)::int AS n, STRING_AGG(DISTINCT t.created_by, ', ') AS actors
      FROM tasks t
     WHERE t.created_by LIKE 'system:%' AND t.created_by NOT LIKE 'system:seed%' AND COALESCE(t.is_sample, false) = false
       AND t.created_at >= NOW() - INTERVAL '90 days'
       AND NOT EXISTS (SELECT 1 FROM fin_audit_log a WHERE a.org_id = t.org_id AND a.entity_id = t.id)
     GROUP BY t.org_id ORDER BY t.org_id`],
];

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    let k = 0;
    for (const [label, sql] of SQL) {
      const rows = await c.query(sql).then(r => r.rows, e => [{ org_id: "(could not read)", n: e.message }]);
      console.log(`${++k}. ${label}:`);
      for (const r of rows) console.log(`  ${r.org_id}  ${Object.entries(r).filter(([x]) => x !== "org_id").map(([x, v]) => `${x} ${v}`).join(", ")}`);
      if (!rows.length) console.log("  none");
    }
    console.log("\nNothing was changed. From AUDIT-3 on, these never happen again: the sweep closes a task into Done with its");
    console.log("reason, and the database writes an audit row for every task a system actor opens. The old voided tasks stay");
    console.log("voided until REPAIR-1 decides whether they belong in Done.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
