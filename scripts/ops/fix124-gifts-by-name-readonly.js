#!/usr/bin/env node
// FIX-124 · GIFTS THAT SAY THEIR CAMPAIGN ONLY IN WORDS, COUNTED BY ORG.
//
// Until FIX-124 a file import, the API and an event guest's gift saved only the campaign's name. Those gifts count toward it while it
// keeps that exact name. From FIX-124 on they are given its ID the moment it is renamed, merged or removed, so nothing needs doing for
// them. The third line below is the one to read: gifts that differ from a campaign's name only by capitals or spaces count toward
// nothing today, and counting them would raise a total somebody has already seen.
//
// READ ONLY. The session is set read-only before the first SELECT; it never writes, to the database or to a file, and has no --apply.
// It prints org ids, counts and dollars: no names, no emails. Trial data (is_sample) is left out.
//
//   DATABASE_URL=… node scripts/ops/fix124-gifts-by-name-readonly.js
"use strict";
const { Pool } = require("pg");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

const KEY = c => `LOWER(BTRIM(REGEXP_REPLACE(${c}, '\\s+', ' ', 'g')))`;
const SQL = `
  WITH names AS (SELECT org_id, name, COUNT(*)::int AS n FROM campaigns WHERE retired_at IS NULL GROUP BY 1, 2),
       keys AS (SELECT DISTINCT org_id, ${KEY("name")} AS k FROM campaigns WHERE retired_at IS NULL),
       said AS (SELECT org_id, campaign, COUNT(*)::int AS n, SUM(amount)::numeric(14,2) AS d FROM gifts
                 WHERE campaign_id IS NULL AND BTRIM(COALESCE(campaign, '')) <> '' AND COALESCE(is_sample, false) = false GROUP BY 1, 2)
  SELECT s.org_id, CASE WHEN c.n = 1 THEN 1 WHEN c.n > 1 THEN 2 WHEN k.k IS NOT NULL THEN 3 ELSE 4 END AS which, SUM(s.n)::int AS n, SUM(s.d) AS d
    FROM said s LEFT JOIN names c ON c.org_id = s.org_id AND c.name = s.campaign LEFT JOIN keys k ON k.org_id = s.org_id AND k.k = ${KEY("s.campaign")}
   GROUP BY 1, 2 ORDER BY 1, 2`;
const WHAT = { 1: "one campaign has this name (they count toward it)", 2: "more than one campaign has it (they count toward each)", 3: "the same but for capitals or spaces (they count toward nothing)", 4: "no campaign has it" };

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log("MODE: READ ONLY (no writes)");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const rows = (await c.query(SQL)).rows, orgs = [...new Set(rows.map(r => r.org_id))];
    console.log(`\nGifts that say a campaign only in words, in ${orgs.length} organizations. Campaigns that were retired aren't compared.`);
    for (const o of orgs) { console.log(`  ${o}`); for (const r of rows.filter(x => x.org_id === o)) console.log(`    ${WHAT[r.which]}: ${r.n}, $${r.d}`); }
    console.log("\nNothing was changed. Counting the ones that differ by capitals or spaces is a question for Jonathan, not for this script.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
