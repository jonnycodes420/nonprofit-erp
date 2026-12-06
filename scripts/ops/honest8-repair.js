#!/usr/bin/env node
// scripts/ops/honest8-repair.js · HONEST-8 item 1. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// HONEST-8 stops new bad rows: a sync check that ran and found nothing wrong is stored "up", with the quiet stretch
// said in its sentence. The rows already stored the old way still read "Silent" on /status until they age out (95
// days): every "Stripe gift sync" and "Other connection syncs" check stored "unknown" with the sentence "Nothing real
// came through in the last 14 days, so there is nothing to call working." The old rule wrote that sentence ONLY when the
// check itself had come back up (server/connections/proof.js publicLine), so each such row is a check that ran and
// passed. Each would read "up", with the new sentence. Rows "unknown" for any other reason (no live connection held)
// are left as they are.
// It changes NOTHING without --apply. --apply writes through scripts/lib/prodGuard's writerDbUrl (a remote database
// needs --i-know-this-is-prod). status_checks belongs to no org; no person, gift or org row is touched.
//
//   DATABASE_URL=… node scripts/ops/honest8-repair.js
//   DATABASE_URL=… node scripts/ops/honest8-repair.js --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const OLD = "%Nothing real came through in the last 14 days, so there is nothing to call working.";
const FROM = "Nothing real came through in the last 14 days, so there is nothing to call working.";
const TO = "Nothing real came through in the last 14 days; the sync itself ran and found nothing wrong.";

async function main() {
  const apply = process.argv.includes("--apply");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try {
    const rows = (await pool.query(
      `SELECT service, COUNT(*)::int AS n, MIN(checked_at) AS first, MAX(checked_at) AS last FROM status_checks
        WHERE service IN ('stripe','connections') AND state = 'unknown' AND detail LIKE $1 GROUP BY service ORDER BY service`, [OLD])).rows;
    let total = 0;
    for (const r of rows) {
      total += r.n;
      console.log(`status page · ${r.service}: ${r.n} check(s) stored "unknown" after passing, ${new Date(r.first).toISOString()} to ${new Date(r.last).toISOString()}; each would read "up".`);
    }
    if (apply && total) {
      const u = await pool.query(`UPDATE status_checks SET state = 'up', detail = REPLACE(detail, $2, $3)
                                   WHERE service IN ('stripe','connections') AND state = 'unknown' AND detail LIKE $1`, [OLD, FROM, TO]);
      console.log(`Updated ${u.rowCount} row(s).`);
    }
    console.log(`\n${apply ? "Applied" : "Dry run, nothing written"}: ${total} status check(s).${apply ? "" : " Add --apply to change them."}`);
  } finally { await pool.end(); }
}
main().catch(e => { console.error(e); process.exit(1); });
