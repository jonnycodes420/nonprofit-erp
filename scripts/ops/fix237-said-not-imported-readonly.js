#!/usr/bin/env node
// FIX-237 · SPREADSHEETS STEWARD CALLED "NOT IMPORTED" THOUGH THEY ARE IN.
//
// Until FIX-237 a deploy or a crash just after a spreadsheet was saved, or an error in the steps that follow, left its job saying it
// was rolled back. The file's own `imports` row says it is in. Those imports say the truth on screen now; this counts how many people
// were told otherwise at the time, because one of them may have imported the file again or typed it in.
//
// READ ONLY: the session is read-only before the first SELECT, and there is no --apply. It prints ids and dates. No names or file names.
//
//   DATABASE_URL=… node scripts/ops/fix237-said-not-imported-readonly.js
"use strict";
const { Pool } = require("pg");
if (!process.env.DATABASE_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, ssl: /localhost|127\.0\.0\.1|\.internal/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false } });
(async () => {
  const db = await pool.connect();
  await db.query("SET default_transaction_read_only = on"); await db.query("SET statement_timeout = '60s'");
  const { rows } = await db.query(`SELECT j.org_id, j.id, to_char(i.committed_at, 'YYYY-MM-DD') AS day, i.gifts_created AS gifts, i.donors_created AS people, i.reversed_at IS NOT NULL AS undone
      FROM sheet_import_jobs j JOIN imports i ON i.id = j.id AND i.org_id = j.org_id WHERE j.status = 'failed' ORDER BY i.committed_at, j.id`);
  console.log(`Saved, and called "Not imported": ${rows.length}, organizations: ${new Set(rows.map(r => r.org_id)).size}`);
  for (const r of rows) console.log(`  ${r.org_id} ${r.id}: ${r.day} · ${r.gifts || 0} gifts · ${r.people || 0} new people${r.undone ? " · undone since" : ""}`);
  db.release(); await pool.end();
})().catch(e => { console.error("Could not count:", e.message); process.exit(1); });
