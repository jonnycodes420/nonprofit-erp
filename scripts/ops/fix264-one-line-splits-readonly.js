#!/usr/bin/env node
// FIX-264 · GIFTS LEFT WITH ONE FUND LINE, COUNTED BY ORG.
//
// Until FIX-264, a split gift marked "Not a gift", put back after its two funds were merged, came back as a split with one
// part. Its amount and the donor's total are right, and since FIX-264 it can be edited: the next save makes it an ordinary
// gift on that fund. This counts how many are left. It repairs nothing.
//
// READ ONLY. The session is set read-only before the one SELECT; it never writes and has no --apply. It prints org ids and
// counts: no names and no amounts.
//
//   DATABASE_URL=… node scripts/ops/fix264-one-line-splits-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

const ONE_LINE = `SELECT org_id, COUNT(*)::int AS gifts FROM (SELECT org_id, gift_id FROM gift_fund_lines GROUP BY org_id, gift_id HAVING COUNT(*) = 1) x
  GROUP BY org_id ORDER BY org_id`;

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const { rows } = await c.query(ONE_LINE);
    for (const r of rows) console.log(`${r.org_id}  ${r.gifts} ${r.gifts === 1 ? "gift" : "gifts"} with one fund line`);
    console.log(rows.length ? "\nNothing was changed. Each one becomes an ordinary gift the next time somebody saves it." : "Nothing was changed. No gift has just one fund line.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
