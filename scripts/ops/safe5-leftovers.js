#!/usr/bin/env node
// SAFE-5 item 5 · SAVED REPORTS STILL ON THE OLD MONDAY EMAIL AFTER THEIR LAST SCHEDULE WAS REMOVED.
//
// Before SAFE-5, removing a report's last schedule (report_schedules) left its old Monday email
// (saved_reports.schedule = 'weekly') on, so the Reports rail kept reading "· weekly" and the Monday
// email kept going (fleet W-1206-Reports-02). From SAFE-5 removing the last schedule stops the Monday
// email too, with Undo. Rows from before still carry the old state: this lists them.
//
// READ ONLY: one READ ONLY session, no --apply. Prints org ids, report ids and a count, never a name
// or a recipient. Stopping their Monday email changes what is sent, so it is a person's decision
// (the report's owner can add and remove a schedule, or Jonathan hands it to REPAIR-1). Skips
// org_creo and org_b72demo.
//
// Usage:
//   node scripts/ops/safe5-leftovers.js                # every org
//   node scripts/ops/safe5-leftovers.js --org=<org_id>
"use strict";
const { Pool } = require("pg");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };

async function scan(client, orgId = null) {
  const { rows } = await client.query(
    `SELECT r.id, r.org_id
       FROM saved_reports r
      WHERE r.schedule = 'weekly'
        AND EXISTS (SELECT 1 FROM report_schedules s WHERE s.org_id = r.org_id AND s.target = 'report:' || r.id AND s.deleted_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM report_schedules s WHERE s.org_id = r.org_id AND s.target = 'report:' || r.id AND s.deleted_at IS NULL)
        AND NOT (r.org_id = ANY($1)) AND ($2::text IS NULL OR r.org_id = $2)
      ORDER BY r.org_id, r.id`, [SKIP_ORGS, orgId]);
  return rows;
}

async function main() {
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");   // it writes nothing, and the session can't
    const rows = await scan(client, arg("org"));
    const byOrg = new Map();
    for (const r of rows) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) || []), r.id]);
    for (const [org, ids] of byOrg) console.log(`${org}: ${ids.length} saved ${ids.length === 1 ? "report" : "reports"} still on the Monday email after the last schedule was removed: ${ids.join(", ")}`);
    console.log(`dry run: ${rows.length} ${rows.length === 1 ? "report" : "reports"} in ${byOrg.size} ${byOrg.size === 1 ? "org" : "orgs"}. Nothing was changed.`);
  } finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan };
