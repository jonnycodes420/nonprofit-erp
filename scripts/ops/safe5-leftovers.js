#!/usr/bin/env node
// SAFE-5 item 5, SAFE-6 item 5 · SAVED REPORTS THAT STILL EMAIL AFTER THEY WERE UNSCHEDULED OR DELETED.
//
// Before SAFE-5, removing a report's last schedule (report_schedules) left its old Monday email
// (saved_reports.schedule = 'weekly') on, so the Reports rail kept reading "· weekly" and the Monday
// email kept going (fleet W-1206-Reports-02). And Delete erased the report's row and left its
// schedules live: they find no report on their day and send nothing, but they stay on the list as
// if they would. From SAFE-5 both stop with the report (with Undo). Rows from before still carry
// the old state:
//   weekly    a saved report still on the Monday email, with schedules that were all removed
//   orphaned  a live schedule for a saved report that no longer exists
//
// Dry run by default, in one READ ONLY transaction. --apply (SAFE-6) clears both in one transaction:
// the Monday email off (schedule NULL, exactly what removing the last schedule does now) and the
// orphaned schedules removed (deleted_at, as Remove does, so the rows are kept). It resolves its
// database through prodGuard.writerDbUrl (a remote one also needs --i-know-this-is-prod).
// Prints org ids, report ids, schedule ids and counts, never a name or a recipient. Skips org_creo
// and org_b72demo. Jonathan runs it on prod (docs/needs-jonathan/SAFE-6.md); never at deploy.
//
// Usage:
//   node scripts/ops/safe5-leftovers.js                          # every org, dry run
//   node scripts/ops/safe5-leftovers.js --org=<org_id>
//   node scripts/ops/safe5-leftovers.js --org=<org_id> --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const apply = process.argv.includes("--apply");
if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();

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

// Live schedules for a saved report (report:<id>, not a standard report std:…) whose report is gone.
async function scanOrphans(client, orgId = null) {
  const { rows } = await client.query(
    `SELECT s.id, s.org_id, substr(s.target, 8) AS report_id
       FROM report_schedules s
      WHERE s.deleted_at IS NULL AND s.target LIKE 'report:%' AND s.target NOT LIKE 'report:std:%'
        AND NOT EXISTS (SELECT 1 FROM saved_reports r WHERE r.org_id = s.org_id AND r.id = substr(s.target, 8))
        AND NOT (s.org_id = ANY($1)) AND ($2::text IS NULL OR s.org_id = $2)
      ORDER BY s.org_id, s.id`, [SKIP_ORGS, orgId]);
  return rows;
}

const byOrg = rows => { const m = new Map(); for (const r of rows) m.set(r.org_id, [...(m.get(r.org_id) || []), r.id]); return m; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

async function main() {
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  const org = arg("org");
  try {
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");   // a dry run writes nothing, and its transaction can't
    const weekly = await scan(client, org), orphans = await scanOrphans(client, org);
    for (const [o, ids] of byOrg(weekly)) console.log(`${o}: ${plural(ids.length, "saved report", "saved reports")} still on the Monday email after the last schedule was removed: ${ids.join(", ")}`);
    for (const [o, ids] of byOrg(orphans)) console.log(`${o}: ${plural(ids.length, "schedule", "schedules")} still live for a saved report that was deleted: ${ids.join(", ")}`);
    if (!apply) {
      await client.query("ROLLBACK");
      console.log(`dry run: ${plural(weekly.length, "report", "reports")} on the Monday email and ${plural(orphans.length, "orphaned schedule", "orphaned schedules")}. Nothing was changed. Run with --apply to clear them.`);
      return;
    }
    const w = weekly.length ? await client.query(
      `UPDATE saved_reports SET schedule = NULL, updated_at = NOW() WHERE id = ANY($1) AND schedule = 'weekly' RETURNING id`, [weekly.map(r => r.id)]) : { rowCount: 0 };
    const s = orphans.length ? await client.query(
      `UPDATE report_schedules SET deleted_at = NOW(), updated_at = NOW() WHERE id = ANY($1) AND deleted_at IS NULL RETURNING id`, [orphans.map(r => r.id)]) : { rowCount: 0 };
    await client.query("COMMIT");
    console.log(`applied: the Monday email stopped on ${plural(w.rowCount, "report", "reports")}; ${plural(s.rowCount, "orphaned schedule", "orphaned schedules")} removed (kept, deleted_at).`);
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan, scanOrphans };
