#!/usr/bin/env node
// HOTFIX-FEE item 3 · HOW MANY GIFTS SINCE THE SHIP INCLUDED FEE COVERAGE.
//
// DONOR-1's four looks started the cover-the-fee box checked. This counts the gifts that carried a covered
// fee since that Ship, so Jonathan can decide about refunds. Counts and totals only: no names, no ids.
//
// READ ONLY. The session is set read-only and there is no --apply; nothing is refunded here.
//
//   DATABASE_URL=… node scripts/ops/hotfix-fee-count-readonly.js [--since=2026-12-18T19:06:00Z] [--until=…]
"use strict";
const { Pool } = require("pg");

const arg = (k, d) => (process.argv.find(a => a.startsWith(`--${k}=`)) || `--${k}=${d}`).slice(k.length + 3);
const SINCE = arg("since", "2026-12-18T19:06:00Z");   // Ship 88d7c780d, pressed 18 Dec 2026 19:06 UTC
const UNTIL = arg("until", new Date().toISOString());
const usd = c => "$" + (Number(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });
const LOOKS = "('evening','morning','editorial','bold')";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) { console.error("Set DATABASE_URL."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(url);
  const pool = new Pool({ connectionString: url, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const gifts = (await c.query(
      `SELECT CASE WHEN gp.design->>'look' IN ${LOOKS} THEN 'on a page wearing one of the four looks' ELSE 'anywhere else' END AS place,
              COUNT(*) FILTER (WHERE g.cover_fee_amount > 0)::int AS covered,
              COALESCE(SUM(ROUND(g.cover_fee_amount * 100)) FILTER (WHERE g.cover_fee_amount > 0), 0)::bigint AS fee_cents,
              COALESCE(SUM(ROUND(g.amount * 100)) FILTER (WHERE g.cover_fee_amount > 0), 0)::bigint AS gift_cents,
              COUNT(*)::int AS online
         FROM gifts g LEFT JOIN giving_pages gp ON gp.id = g.giving_page_id AND gp.org_id = g.org_id
        WHERE g.created_at >= $1 AND g.created_at < $2 AND g.stripe_payment_id IS NOT NULL
        GROUP BY 1 ORDER BY 1 DESC`, [SINCE, UNTIL])).rows;
    const [subs] = (await c.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(ROUND(cover_fee_amount * 100)), 0)::bigint AS fee_cents
         FROM recurring_subscriptions WHERE created_at >= $1 AND created_at < $2 AND cover_fee_amount > 0`, [SINCE, UNTIL])).rows;
    console.log(`Read only. Online gifts recorded ${SINCE} to ${UNTIL}.`);
    for (const r of gifts) console.log(`  ${r.place}: ${r.covered} of ${r.online} gifts included a covered fee; fees ${usd(r.fee_cents)}, gifts ${usd(r.gift_cents)} in all`);
    const sum = k => gifts.reduce((a, r) => a + Number(r[k]), 0);
    console.log(`TOTAL: ${sum("covered")} of ${sum("online")} gifts included a covered fee; fees ${usd(sum("fee_cents"))}, gifts ${usd(sum("gift_cents"))} in all.`);
    console.log(`Repeating gifts started in that time with a covered fee: ${subs.n}, adding ${usd(subs.fee_cents)} to each round of charges.`);
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error("Could not read:", e.message); process.exit(2); });
