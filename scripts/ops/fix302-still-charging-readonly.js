#!/usr/bin/env node
// FIX-302 · PEOPLE MARKED DECEASED WHOSE MONTHLY OR YEARLY CARD GIFT STILL CHARGES. READ-ONLY.
//
// Counts them for each organization and lists record ids, never a name. It writes nothing and has no --apply: whether a
// gift stops is a conversation with the family.
//
// Usage: DATABASE_URL=… node scripts/ops/fix302-still-charging-readonly.js
"use strict";
const { Pool } = require("pg");

(async () => {
  const url = process.env.DATABASE_URL;
  if (!url) { console.error("Set DATABASE_URL."); process.exit(1); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  const c = await pool.connect();
  try {
    await c.query("BEGIN READ ONLY");
    const r = await c.query(`SELECT d.org_id, COUNT(DISTINCT d.id)::int AS people, string_agg(DISTINCT d.id, ', ') AS ids
        FROM donors d JOIN recurring_subscriptions s ON s.donor_id = d.id AND s.org_id = d.org_id
       WHERE d.deceased IS TRUE AND d.erased_at IS NULL AND s.status IN ('active','recovered','past_due','recovering','paused') AND d.org_id <> 'org_creo'
       GROUP BY d.org_id ORDER BY d.org_id`);
    await c.query("ROLLBACK");
    if (!r.rows.length) console.log("Nobody marked deceased has a monthly or yearly card gift still running.");
    for (const x of r.rows) console.log(`${x.org_id}: ${x.people} (${x.ids})`);
  } finally { c.release(); await pool.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
