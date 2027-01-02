#!/usr/bin/env node
// FIX-227 · SPLIT GIFTS WHOSE REFUNDS SIT ON THE WRONG FUND. A COUNT, READ ONLY. Organization ids and counts; never a name or an amount.
//   DATABASE_URL=… node scripts/ops/fix227-split-refunds-readonly.js [--org <org id>] [--ids]      (--ids adds gift ids)
// One READ ONLY transaction, so Postgres refuses any write. 1 and 2 come right by themselves when FIX-227 ships; 3 does not, and needs a person.
"use strict";
const { Client } = require("pg");
const url = process.env.DATABASE_URL, i = process.argv.indexOf("--org"), org = i > 0 ? process.argv[i + 1] : null, ids = process.argv.includes("--ids");
if (!url) { console.error("Set DATABASE_URL."); process.exit(2); }
const SPLIT = "EXISTS (SELECT 1 FROM gift_fund_lines l WHERE l.gift_id = g.id AND l.org_id = g.org_id)";
const Q = {
  "1. Split gifts with a refund, taken off the largest fund only": `SELECT DISTINCT g.org_id, g.id FROM gifts g JOIN gifts r ON r.refund_of = g.id AND r.org_id = g.org_id WHERE ${SPLIT}`,
  "2. Split gifts lowered since by Stripe, whose fund lines still say the old amount": `SELECT g.org_id, g.id FROM gifts g WHERE ${SPLIT} AND g.amount <> (SELECT SUM(l.amount) FROM gift_fund_lines l WHERE l.gift_id = g.id AND l.org_id = g.org_id)`,
  "3. Gifts moved to another fund after a refund, whose refund stayed behind": `SELECT DISTINCT g.org_id, g.id FROM gifts g JOIN gifts r ON r.refund_of = g.id AND r.org_id = g.org_id WHERE NOT ${SPLIT} AND COALESCE(r.fund_id, '') <> COALESCE(g.fund_id, '')`,
};
(async () => {
  const c = new Client({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  await c.connect(); await c.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  for (const [name, sql] of Object.entries(Q)) {
    const { rows } = await c.query(`SELECT org_id, COUNT(*)::int AS n, array_agg(id ORDER BY id) AS ids FROM (${sql}) x WHERE $1::text IS NULL OR org_id = $1 GROUP BY 1 ORDER BY 2 DESC, 1`, [org]);
    console.log(name + ": " + rows.reduce((t, r) => t + r.n, 0));
    for (const r of rows) console.log(`   ${r.org_id}: ${r.n}${ids ? "  " + r.ids.join(" ") : ""}`);
  }
  await c.query("ROLLBACK"); await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
