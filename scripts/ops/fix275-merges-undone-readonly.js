#!/usr/bin/env node
// FIX-275 · MERGES UNDONE OUT OF ORDER, AND EDITS AN UNDO LOST, COUNTED BY ORGANIZATION ID.
//
// READ ONLY: one READ ONLY transaction, no --apply. Prints organization ids and counts; no name, no amount.
//   DATABASE_URL=... node scripts/ops/fix275-merges-undone-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

// An Undo pressed since FIX-275 went live is right, in any order, and isn't counted.
const SHIPPED = `COALESCE((SELECT MIN(ran_at) FROM schema_changes WHERE name = '2027-01-02-fix275'), 'infinity')`;
// An older merge `m` undone while a newer one `n` into the same person still stood.
const PAIRS = `SELECT m.org_id, m.kept_id, m.id, bool_or(n.undone_at IS NULL) AS stands, bool_or(n.undone_at IS NOT NULL) AS both
  FROM donor_merges m JOIN donor_merges n ON n.org_id = m.org_id AND n.kept_id = m.kept_id AND n.id <> m.id
   AND n.created_at > m.created_at AND n.created_at < m.undone_at AND (n.undone_at IS NULL OR n.undone_at > m.undone_at)
  WHERE m.undone_at IS NOT NULL AND m.undone_at < ${SHIPPED} GROUP BY 1, 2, 3`;
const per = (sql, where) => `SELECT x.org_id, COUNT(DISTINCT x.kept_id)::int AS n FROM (${sql}) x WHERE ${where} GROUP BY 1 ORDER BY 1`;
// A person's own change to the kept record between the merge and its Undo: not a merge's write, nor an Undo's.
const EDITED = `SELECT m.org_id, COUNT(DISTINCT m.id)::int AS n FROM donor_merges m
  JOIN person_changes p ON p.org_id = m.org_id AND p.donor_id = m.kept_id AND p.created_at > m.created_at AND p.created_at < COALESCE(m.undone_at, NOW())
  LEFT JOIN fin_audit_log l ON l.id = p.audit_id AND l.org_id = p.org_id
  WHERE COALESCE(l.request_path, '') NOT LIKE '%merge%' AND p.created_by NOT LIKE 'system:%'`;

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  const say = async (label, sql) => { const { rows } = await c.query(sql); console.log(`${label}: ${rows.length ? "" : "none"}`); for (const r of rows) console.log(`  ${r.org_id}  ${r.n}`); };
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}\nMODE: READ ONLY (no writes)\n`);
    await c.query("BEGIN TRANSACTION READ ONLY");
    await c.query("SET LOCAL statement_timeout = '60s'");
    await say("People whose merges were all undone, but oldest first (their record may hold somebody else's details now)", per(PAIRS, "x.both"));
    await say("People with an older merge undone and a newer one still standing (undoing the newer one would do it)", per(PAIRS, "x.stands"));
    await say("Undone merges where the kept record had been edited in between (those edits were lost)", `${EDITED} AND m.undone_at < ${SHIPPED} GROUP BY 1 ORDER BY 1`);
    await say("Merges that can still be undone, with an edit that Undo would lose until FIX-275 is live", `${EDITED} AND m.undone_at IS NULL AND m.created_at > NOW() - INTERVAL '30 days' GROUP BY 1 ORDER BY 1`);
    console.log("\nNothing was changed. Putting any of these right is a person's decision.");
  } finally { await c.query("ROLLBACK").catch(() => {}); c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
