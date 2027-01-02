#!/usr/bin/env node
// FIX-270 · READ ONLY. What gifts that are gone left running, and pledges and memberships they left wrong, by organization id.
// No names, no amounts, no writes. node scripts/ops/fix270-gone-gifts-readonly.js   (DATABASE_URL in the environment)
// The first three can still send an email. `ids`: the first five people, to open and stop by hand.
const { Client } = require("pg");
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect(); await c.query("BEGIN TRANSACTION READ ONLY"); await c.query("SET LOCAL statement_timeout='60s'");
  const show = async (t, sql) => { const r = await c.query(sql); console.log(`\n${t}: ${r.rows.length ? "" : "none"}`); if (r.rows.length) console.table(r.rows); };
  await show("Journeys still running for a gift that is gone", `SELECT p.org_id, count(*)::int AS n, (array_agg(DISTINCT p.donor_id))[1:5] AS ids
      FROM cultivation_plans p WHERE p.status='active' AND p.source_gift_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id=p.source_gift_id AND g.org_id=p.org_id) GROUP BY 1 ORDER BY 1`);
  await show("Journeys still running for a gift refunded in full", `SELECT p.org_id, count(*)::int AS n, (array_agg(DISTINCT p.donor_id))[1:5] AS ids
      FROM cultivation_plans p JOIN gifts g ON g.id=p.source_gift_id AND g.org_id=p.org_id WHERE p.status='active' AND g.refunded_in_full IS TRUE GROUP BY 1 ORDER BY 1`);
  await show("First-gift sequences still running for somebody with no gift left", `SELECT e.org_id, count(*)::int AS n, (array_agg(DISTINCT e.donor_id))[1:5] AS ids
      FROM sequence_enrollments e JOIN sequences s ON s.id=e.sequence_id WHERE e.status='active' AND s.trigger IN ('first_gift','first_recurring') AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id=e.org_id AND g.donor_id=e.donor_id AND g.amount>0 AND g.refunded_in_full IS NOT TRUE) GROUP BY 1 ORDER BY 1`);
  await show("Installments paid by a gift that is not on their pledge", `SELECT i.org_id, count(*)::int AS n, (array_agg(DISTINCT g.donor_id))[1:5] AS ids
      FROM pledge_installments i JOIN gifts g ON g.id=i.paid_gift_id AND g.org_id=i.org_id WHERE g.pledge_id IS DISTINCT FROM i.pledge_id GROUP BY 1 ORDER BY 1`);
  await show("Open pledges with every installment paid", `SELECT p.org_id, count(*)::int AS n, (array_agg(DISTINCT p.donor_id))[1:5] AS ids
      FROM pledges p WHERE p.status='open' AND EXISTS (SELECT 1 FROM pledge_installments i WHERE i.pledge_id=p.id) AND NOT EXISTS (SELECT 1 FROM pledge_installments i WHERE i.pledge_id=p.id AND i.paid_gift_id IS NULL) GROUP BY 1 ORDER BY 1`);
  await show("Current memberships renewed by a gift that is gone", `SELECT m.org_id, count(*)::int AS n, (array_agg(DISTINCT m.donor_id))[1:5] AS ids
      FROM memberships m WHERE m.status IN ('active','grace') AND m.source='payment' AND m.gift_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id=m.gift_id AND g.org_id=m.org_id) GROUP BY 1 ORDER BY 1`);
  await c.query("ROLLBACK"); await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
