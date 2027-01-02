#!/usr/bin/env node
// FIX-249 · GIFTS LEFT ON THE WRONG RECORD BY A MERGE, COUNTED BY ORGANIZATION ID.
//
// READ ONLY: one READ ONLY transaction, no --apply. Prints organization ids and counts; no name, no amount.
//   DATABASE_URL=... node scripts/ops/fix249-merged-gifts-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { storedTotalsDiff } = require("../../shared/numbers/donorTotals");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

const SQL = [
  ["Refunds on a different record than their gift", `SELECT r.org_id, COUNT(*)::int AS n FROM gifts r JOIN gifts g ON g.id = r.refund_of AND g.org_id = r.org_id
      WHERE r.donor_id IS DISTINCT FROM g.donor_id GROUP BY r.org_id ORDER BY r.org_id`],
  ["Gifts and refunds on a record that was merged away", `SELECT g.org_id, COUNT(*)::int AS n FROM gifts g WHERE EXISTS (SELECT 1 FROM donor_merges m
      WHERE m.org_id = g.org_id AND m.merged_id = g.donor_id AND m.undone_at IS NULL) GROUP BY g.org_id ORDER BY g.org_id`],
];

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  const read = async (sql, args = []) => { let i = 0; return (await c.query(sql.replace(/\?/g, () => `$${++i}`), args)).rows; };
  const say = (k, label, rows) => { console.log(`${k}. ${label}:`); for (const r of rows) console.log(`  ${r.org_id}  ${r.n}`); if (!rows.length) console.log("  none"); };
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}\nMODE: READ ONLY (no writes)\n`);
    await c.query("BEGIN TRANSACTION READ ONLY");
    await c.query("SET LOCAL statement_timeout = '60s'");
    let k = 0;
    for (const [label, sql] of SQL) say(++k, label, await read(sql));
    const off = [];   // a merged-away record keeps its last stored total, hidden, on purpose: only people still on file are compared
    for (const o of await read("SELECT DISTINCT org_id FROM donor_merges ORDER BY org_id")) {
      const were = new Set((await read("SELECT d.id FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id = d.org_id AND d.id IN (m.kept_id, m.merged_id))", [o.org_id])).map(r => r.id));
      const n = (await storedTotalsDiff(read, o.org_id)).filter(r => were.has(r.id)).length;
      if (n) off.push({ org_id: o.org_id, n });
    }
    say(++k, "People who were in a merge and whose stored total differs from their gifts", off);
    console.log("\nNothing was changed. Putting any of these right is a person's decision.");
  } finally { await c.query("ROLLBACK").catch(() => {}); c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
