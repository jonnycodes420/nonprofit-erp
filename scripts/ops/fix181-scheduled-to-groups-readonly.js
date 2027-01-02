#!/usr/bin/env node
// scripts/ops/fix181-scheduled-to-groups-readonly.js · FIX-181. How many scheduled emails go to a group or to people picked one by one, per organization, and
// how many of those have the people an admin said yes to kept. The others go as they would have before this build, until
// an admin saves or approves them again. Reads only: ids and counts, no names, no words. DATABASE_URL names the database.
"use strict";
const { Client } = require("pg");

(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "") ? false : { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("BEGIN READ ONLY");
    const there = (await c.query("SELECT to_regclass('campaign_yes_people') IS NOT NULL AS yes")).rows[0].yes;
    const { rows } = await c.query(`SELECT c.org_id, COUNT(*)::int AS scheduled, ${there ? "COUNT(y.campaign_id)::int" : "0"} AS kept, MIN(c.scheduled_at) AS first
      FROM campaigns c ${there ? "LEFT JOIN campaign_yes_people y ON y.campaign_id = c.id" : ""}
     WHERE c.status = 'scheduled' AND (c.segment LIKE '%"audienceId"%' OR c.segment LIKE '%"donorIds"%') GROUP BY c.org_id ORDER BY c.org_id`);
    for (const r of rows) console.log(`${r.org_id}  scheduled for a group or picked people: ${r.scheduled}  with their people kept: ${r.kept}  first: ${r.first ? new Date(r.first).toISOString() : "no time"}`);
    console.log(`${rows.length} organization${rows.length === 1 ? "" : "s"}.`);
  } finally { await c.query("ROLLBACK").catch(() => {}); await c.end(); }
})().catch(e => { console.error("couldn't read:", e.message); process.exit(1); });
