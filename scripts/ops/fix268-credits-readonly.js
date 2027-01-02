#!/usr/bin/env node
// FIX-268 · IMPORTED GIFTS THAT MAY BE A CREDIT COUNTED AS MONEY, BY ORG.
//
// READ ONLY. The session is read-only before the first SELECT; there is no --apply. Organization and import ids, counts and dollars only.
//   DATABASE_URL=… node scripts/ops/fix268-credits-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { formatCents } = require("../../server/money/cents");
const { NOT_CREDIT } = require("../../server/money/creditTypes");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
async function main() {
  const pool = new Pool({ connectionString: DB_URL, ssl: /localhost|127\.0\.0\.1/.test(DB_URL) ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}\nMODE: READ ONLY (no writes)\n`);
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const typed = (await c.query(`SELECT g.org_id, COUNT(*)::int AS n, ROUND(SUM(g.amount) * 100)::bigint AS cents FROM gifts g
      WHERE g.import_id IS NOT NULL AND LOWER(COALESCE(g.type, '')) ~ '\\m(match|matched|matching|mg|peer|recognition)\\M'
        AND LOWER(COALESCE(g.type, '')) ~ '\\m(credits?|potential|expected|requested|pending|write.?off)\\M' AND LOWER(COALESCE(g.type, '')) !~ 'credit ?card' AND ${NOT_CREDIT("g")}
      GROUP BY 1 ORDER BY 2 DESC`)).rows;
    console.log("Typed as a credit or an unpaid match in the file, and counted as money today:");
    for (const r of typed) console.log(`    ${r.org_id}: ${r.n} gifts, ${formatCents(Number(r.cents))}`);
    if (!typed.length) console.log("    none");
    const pairs = (await c.query(`SELECT p.org_id, p.import_id, COUNT(DISTINCT p.id)::int AS n, ROUND(SUM(p.amount) * 100)::bigint AS cents FROM gifts p JOIN donors pd ON pd.id = p.donor_id
      WHERE p.import_id IS NOT NULL AND p.amount > 0 AND COALESCE(pd.kind, '') <> 'organisation'
        AND EXISTS (SELECT 1 FROM gifts c JOIN donors cd ON cd.id = c.donor_id WHERE c.org_id = p.org_id AND c.import_id = p.import_id AND c.date = p.date AND c.amount = p.amount AND cd.kind = 'organisation')
      GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 100`)).rows;
    console.log("\nOnly a place to look: a person and an organization with the same amount on the same day in one import. Many are real gifts.");
    for (const r of pairs) console.log(`    ${r.org_id}, import ${r.import_id}: ${r.n} gifts, ${formatCents(Number(r.cents))}`);
    if (!pairs.length) console.log("    none");
    console.log("\nNothing was changed.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
