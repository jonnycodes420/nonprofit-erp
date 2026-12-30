#!/usr/bin/env node
// FIX-255 · READ ONLY. Deposits that stopped partway, and slips that look recorded twice, by organization id.
// No names, no amounts, no writes. node scripts/ops/fix255-half-deposits-readonly.js   (DATABASE_URL in the environment)
const { Client } = require("pg");
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect(); await c.query("BEGIN TRANSACTION READ ONLY"); await c.query("SET LOCAL statement_timeout='60s'");
  const show = async (t, sql) => { const r = await c.query(sql); console.log(`\n${t}: ${r.rows.length ? "" : "none"}`); if (r.rows.length) console.table(r.rows); };
  await show("Gifts from a deposit that is on no list", `SELECT g.org_id, split_part(g.idempotency_key, ':', 2) AS stopped_deposit, count(*)::int AS gifts, min(left(g.date::text,10)) AS day
      FROM gifts g WHERE g.idempotency_key LIKE 'deposit:imp%' AND NOT EXISTS (SELECT 1 FROM imports i WHERE i.id = split_part(g.idempotency_key, ':', 2)) GROUP BY 1,2 ORDER BY 1,4`);
  await show("Gifts marked as on a deposit that isn't there", `SELECT g.org_id, substr(g.deposit_ref, 13) AS stopped_deposit, count(*)::int AS gifts FROM gifts g
      WHERE g.deposit_ref LIKE 'deposit run imp%' AND NOT EXISTS (SELECT 1 FROM imports i WHERE i.id = substr(g.deposit_ref, 13)) GROUP BY 1,2 ORDER BY 1`);
  await show("The same day and slip total, recorded more than once", `SELECT org_id, summary_json::jsonb->>'depositDate' AS day, count(*)::int AS deposits FROM imports
      WHERE shape='deposit' AND reversed_at IS NULL GROUP BY org_id, 2, summary_json::jsonb->>'slipCents' HAVING count(*) > 1 ORDER BY 1,2`);
  await c.query("ROLLBACK"); await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
