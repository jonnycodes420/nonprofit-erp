#!/usr/bin/env node
// FIX-251 · WHAT WAS SAVED ON A RECORD AFTER IT WAS MERGED AWAY OR PUT IN THE TRASH, COUNTED BY ORGANIZATION ID.
//
// READ ONLY: one READ ONLY transaction, no --apply. Prints organization ids and counts; no name, no amount.
//   DATABASE_URL=... node scripts/ops/fix251-saved-on-merged-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

// table, what it is called here. Each has org_id, donor_id and created_at.
const TABLES = [["gifts", "gifts"], ["pledges", "pledges"], ["offline_recurring_plans", "monthly gifts by check"], ["planned_gifts", "planned gifts"], ["tasks", "tasks"], ["interactions", "notes, calls and timeline lines"], ["event_attendees", "event guests"], ["donor_designations", "designations"]];
const MERGED = t => `SELECT x.org_id, COUNT(*)::int AS n FROM ${t} x WHERE EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id = x.org_id AND m.merged_id = x.donor_id AND m.undone_at IS NULL AND x.created_at > m.created_at) GROUP BY x.org_id ORDER BY x.org_id`;
const TRASH = t => `SELECT x.org_id, COUNT(*)::int AS n FROM ${t} x JOIN donors d ON d.id = x.donor_id AND d.org_id = x.org_id WHERE d.deleted_at IS NOT NULL AND d.erased_at IS NULL AND x.created_at > d.deleted_at
  AND NOT EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id = d.org_id AND m.merged_id = d.id AND m.undone_at IS NULL) GROUP BY x.org_id ORDER BY x.org_id`;
const STUCK = `SELECT m.org_id, COUNT(*)::int AS n FROM donor_merges m JOIN donor_rhythm r ON r.org_id = m.org_id AND r.donor_id = m.merged_id
  WHERE m.undone_at IS NULL AND m.created_at > NOW() - INTERVAL '30 days' AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(m.moved, '[]')::jsonb || COALESCE(m.set_aside, '[]')::jsonb) s WHERE s->>'table' = 'donor_rhythm') GROUP BY m.org_id ORDER BY m.org_id`;

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  const say = async (label, sql) => { const { rows } = await c.query(sql); console.log(`${label}: ${rows.length ? "" : "none"}`); for (const r of rows) console.log(`  ${r.org_id}  ${r.n}`); };
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}\nMODE: READ ONLY (no writes)\n`);
    await c.query("BEGIN TRANSACTION READ ONLY");
    await c.query("SET LOCAL statement_timeout = '60s'");
    for (const [t, name] of TABLES) await say(`On a merged-away record, ${name}`, MERGED(t));
    for (const [t, name] of TABLES) await say(`On somebody in the Trash, ${name}`, TRASH(t));
    await say("Merges of the last 30 days whose Undo would fail", STUCK);
    console.log("\nNothing was changed. Putting any of these right is a person's decision.");
  } finally { await c.query("ROLLBACK").catch(() => {}); c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
