#!/usr/bin/env node
// scripts/ops/fix242-meetings-readonly.js · FIX-242. Lists, changing nothing, meetings whose note names an amount pledged or given
// where that person has no pledge or gift of that amount from the meeting's day on. Ids, amount and date only: no names,
// no notes. A line is something to look at, not proof: "her sister gave $900" is listed too. Then it counts open pledges
// with no payment written down. READ ONLY: one READ ONLY transaction that rolls back, no --apply, nothing is repaired.
//
//   DATABASE_URL=… node scripts/ops/fix242-meetings-readonly.js
"use strict";
const { Pool } = require("pg");
if (!process.env.DATABASE_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || /localhost/.test(process.env.DATABASE_URL || "") ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    await c.query("BEGIN TRANSACTION READ ONLY"); await c.query("SET LOCAL statement_timeout='60s'");
    const { rows } = await c.query(`
      WITH m AS (SELECT e.id, e.org_id, e.starts_at::date AS day, e.logged_at, e.person_ids, m[1] AS raw
                   FROM calendar_events e JOIN orgs o ON o.id=e.org_id, LATERAL regexp_matches(e.note, '\\$\\s?([0-9][0-9,]*(?:\\.[0-9]{2})?)', 'g') AS m
                  WHERE e.logged_at IS NOT NULL AND e.note ~* '(pledg|promis|commit|gave|given|donat|gift|check|cheque)'),
           a AS (SELECT *, replace(raw, ',', '')::numeric AS amount FROM m)
      SELECT a.org_id, a.id AS meeting, a.day::text, a.amount::text, a.person_ids[1] AS person FROM a
       WHERE a.amount > 0
         AND NOT EXISTS (SELECT 1 FROM pledges p WHERE p.org_id=a.org_id AND p.donor_id=ANY(a.person_ids) AND p.amount=a.amount AND p.created_at >= a.day - 1)
         AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id=a.org_id AND g.donor_id=ANY(a.person_ids) AND g.amount=a.amount AND NULLIF(LEFT(g.date::text,10),'')::date >= a.day - 1)
       ORDER BY a.org_id, a.day`);
    for (const r of rows) console.log([r.org_id, r.meeting, r.day, "$" + r.amount, r.person].join("  "));
    const { rows: [n] } = await c.query("SELECT count(*)::int AS n FROM pledges p WHERE status='open' AND COALESCE(is_match,false)=false AND NOT EXISTS (SELECT 1 FROM pledge_installments i WHERE i.pledge_id=p.id)");
    console.log(`${rows.length} meeting notes to look at. ${n.n} open pledges have no payment written down (some were imported that way on purpose).`);
    await c.query("ROLLBACK");
  } finally { c.release(); await pool.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
