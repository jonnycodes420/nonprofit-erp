#!/usr/bin/env node
// FIX-135 · CAMPAIGNS SET TO GO THAT NO ADMIN MAY HAVE SAID YES TO.
//
// Until FIX-135 a save with a time on it scheduled a campaign whoever pressed it, and somebody who is not an admin could
// change one an admin had scheduled or approved. One already waiting to go still goes. This lists them:
//   1. scheduled, with no approval, and its last change in the audit log wasn't by an admin (or isn't in the log);
//   2. approved, still scheduled, and changed since the approval by somebody who isn't an admin.
//
// READ ONLY. The session is set read-only before the SELECT; it never writes and has no --apply. It prints the org's id,
// the campaign's id, the time, and the role of whoever changed it last: no names, no addresses, no words. The role is the
// one they hold in that org today. An admin's own scheduling left no mark on the campaign, so a line here is a question
// for that org, never a wrong campaign: nothing should be cancelled from this list alone.
//
//   DATABASE_URL=… node scripts/ops/fix135-scheduled-without-admin-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

// A test, and a campaign's briefing, change nothing a donor sees.
const LIST = `SELECT c.org_id, c.id, c.scheduled_at, c.approved_at IS NOT NULL AS approved,
    CASE WHEN a.id IS NULL THEN 'not in the log' WHEN a.actor_kind = 'support' THEN 'admin'
         WHEN u.id IS NULL THEN COALESCE(a.actor_kind, 'unknown') WHEN u.org_id = c.org_id THEN COALESCE(u.role, 'staff')
         ELSE COALESCE(m.role, 'no longer in the organization') END AS role
  FROM campaigns c
  LEFT JOIN LATERAL (SELECT l.id, l.user_id, l.actor_kind, l.created_at FROM fin_audit_log l
      WHERE l.org_id = c.org_id AND l.entity_type = 'campaign' AND l.entity_id = c.id AND COALESCE(l.status_code, 200) < 400
        AND COALESCE(l.request_method, '') <> 'GET' AND COALESCE(l.request_path, '') !~ '/(test|briefing)([?]|$)'
      ORDER BY l.created_at DESC, l.id DESC LIMIT 1) a ON true
  LEFT JOIN users u ON u.id = a.user_id
  LEFT JOIN org_memberships m ON m.user_id = a.user_id AND m.org_id = c.org_id AND m.revoked_at IS NULL
 WHERE c.status = 'scheduled' AND (c.approved_at IS NULL OR a.created_at > c.approved_at + INTERVAL '5 seconds')
 ORDER BY c.org_id, c.scheduled_at, c.id`;

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const rows = (await c.query(LIST)).rows.filter(r => r.role !== "admin");
    const show = (title, list) => { console.log(`${title}: ${list.length}`);
      for (const r of list) console.log(`  ${r.org_id}  ${r.id}  ${r.scheduled_at ? new Date(r.scheduled_at).toISOString() : "no time"}  last changed by: ${r.role}`); };
    show("1. Scheduled, never approved, last changed by somebody who isn't an admin", rows.filter(r => !r.approved));
    show("2. Approved, then changed by somebody who isn't an admin", rows.filter(r => r.approved));
    console.log("\nNothing was changed. Ask the organization about a line here before its time.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
