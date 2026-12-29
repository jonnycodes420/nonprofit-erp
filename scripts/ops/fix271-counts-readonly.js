#!/usr/bin/env node
// scripts/ops/fix271-counts-readonly.js · FIX-271. Counts, changing nothing, what Data Health's old rules may have saved: ZIPs that are the
// number of the person's own box, unit or road (PO Box 11842, ZIP 11842), and names like "J.r. Smith". By organization, counts only:
// no names, no addresses. A ZIP counted here can very rarely be right, so a person looks at each. READ ONLY: one READ ONLY
// transaction that rolls back, no --apply, nothing is repaired.
//
//   DATABASE_URL=… node scripts/ops/fix271-counts-readonly.js
"use strict";
const { Pool } = require("pg");
const { zipIn } = require("../../server/dataHealth/suggestions");   // the rule Data Health uses now
if (!process.env.DATABASE_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || /localhost/.test(process.env.DATABASE_URL || "") ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    await c.query("BEGIN TRANSACTION READ ONLY"); await c.query("SET LOCAL statement_timeout='60s'");
    const { rows: zips } = await c.query(`SELECT org_id, address, address2, LEFT(zip, 5) AS zip FROM donors
      WHERE deleted_at IS NULL AND zip ~ '^\\d{5}' AND (address ~ (LEFT(zip, 5) || '(-\\d{4})?\\s*$') OR address2 ~ (LEFT(zip, 5) || '(-\\d{4})?\\s*$'))`);
    const byOrg = new Map();
    const ends = (line, zip) => new RegExp(`${zip}(-\\d{4})?\\s*$`).test(String(line || ""));
    for (const r of zips) if ((ends(r.address, r.zip) && !zipIn(r.address, "")) || (ends(r.address2, r.zip) && !zipIn(r.address2, r.address))) byOrg.set(r.org_id, (byOrg.get(r.org_id) || 0) + 1);
    for (const [org, n] of byOrg) console.log(`${org}  ${n} with a ZIP that looks like their own box, unit or road number`);
    const { rows: names } = await c.query("SELECT org_id, count(*)::int AS n FROM donors WHERE deleted_at IS NULL AND name ~ '(^|\\s)[A-Z]\\.[a-z]\\.(\\s|$)' GROUP BY 1 ORDER BY 2 DESC");
    for (const r of names) console.log(`${r.org_id}  ${r.n} named like "J.r. Smith"`);
    console.log(`${[...byOrg.values()].reduce((a, b) => a + b, 0)} ZIPs and ${names.reduce((a, r) => a + r.n, 0)} names to look at.`);
    await c.query("ROLLBACK");
  } finally { c.release(); await pool.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
