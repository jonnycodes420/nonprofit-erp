#!/usr/bin/env node
// scripts/ops/fix285-thanks-readonly.js · FIX-285. Counts, changing nothing, thank-you steps that a meeting or an email marked done
// while a gift of that person still waits for thanks and has no thank-you task or open step. Numbers per organization
// only: no names, no gifts. A line is something to look at; every gift counted is still under To thank.
//
//   DATABASE_URL=… node scripts/ops/fix285-thanks-readonly.js
"use strict";
const { Pool } = require("pg");
const { AWAITING } = require("../../shared/numbers/thanks");
if (!process.env.DATABASE_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
(async () => {
  const url = process.env.DATABASE_URL, local = process.env.DB_SSL === "disable" || /localhost/.test(url);
  const pool = new Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    await c.query("BEGIN TRANSACTION READ ONLY"); await c.query("SET LOCAL statement_timeout='60s'");
    const { rows } = await c.query(`
      WITH closed AS (
        SELECT DISTINCT t.org_id, t.donor_id FROM threads t JOIN interactions i ON i.id = t.closing_interaction_id
         WHERE t.close_kind = 'outcome' AND t.next_step_type IN ('thank','thank_you_note')
           AND (i.metadata::jsonb ? 'calendar_event_id' OR i.metadata::jsonb ? 'message_id')
           AND EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = t.org_id AND g.donor_id = t.donor_id AND ${AWAITING("g")}
                          AND (g.id = t.opening_gift_id OR g.created_at <= t.closed_at) AND g.created_at >= t.created_at - INTERVAL '1 day')
           AND NOT EXISTS (SELECT 1 FROM threads o WHERE o.org_id = t.org_id AND o.donor_id = t.donor_id AND o.closed_at IS NULL AND o.next_step_type IN ('thank','thank_you_note'))
           AND NOT EXISTS (SELECT 1 FROM tasks k WHERE k.org_id = t.org_id AND k.donor_id = t.donor_id AND k.thanks_gift_id IS NOT NULL AND k.voided_at IS NULL AND COALESCE(k.done,0) = 0))
      SELECT org_id, count(*)::int AS people FROM closed GROUP BY org_id ORDER BY 2 DESC`);
    for (const r of rows) console.log(r.org_id, r.people);
    console.log(`${rows.reduce((n, r) => n + r.people, 0)} people in ${rows.length} organizations. Nothing was changed.`);
    await c.query("ROLLBACK");
  } finally { c.release(); await pool.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
