#!/usr/bin/env node
// scripts/ops/fix246-meeting-due-readonly.js · FIX-246. Lists, changing nothing, open pledges written up after a meeting whose
// due date is the meeting's own day: before FIX-246 the form chose that day, so they read late, and are chased, from the next one.
// Ids, the day and how many reminders went: no names, no amounts, no notes. READ ONLY: one READ ONLY transaction that rolls back,
// no --apply, nothing is repaired. A person changes the due date on the profile, if another day was agreed.
//
//   DATABASE_URL=… node scripts/ops/fix246-meeting-due-readonly.js
"use strict";
const { Pool } = require("pg");
if (!process.env.DATABASE_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || /localhost/.test(process.env.DATABASE_URL || "") ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    await c.query("BEGIN TRANSACTION READ ONLY"); await c.query("SET LOCAL statement_timeout='60s'");
    const { rows } = await c.query(`
      SELECT p.org_id, p.id, p.donor_id, LEFT(p.due_date::text, 10) AS due, COALESCE(p.reminder_step, 0) AS sent
        FROM pledges p
       WHERE p.status = 'open' AND COALESCE(p.is_match, false) = false
         AND LEFT(p.due_date::text, 10) = substring(p.notes FROM '^From the meeting on ([0-9]{4}-[0-9]{2}-[0-9]{2})')
       ORDER BY p.org_id, due`);
    for (const r of rows) console.log([r.org_id, r.id, r.donor_id, r.due, `${r.sent} of 4 reminders sent`].join("  "));
    console.log(`${rows.length} open pledges are due on the day of the meeting they were written up after.`);
    await c.query("ROLLBACK");
  } finally { c.release(); await pool.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
