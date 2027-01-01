#!/usr/bin/env node
// FIX-247 · ONE-TAP GIFTS WITH ANOTHER ONLINE GIFT FROM THE SAME PERSON WITHIN AN HOUR. READ-ONLY.
//
// Somebody may have meant one gift or two, and only they know: this can't tell. It lists the pairs so staff can look, ask, and
// refund one if it wasn't meant. Refunded gifts are left out. Ids, amounts and times only: no names. One READ ONLY
// transaction, and there is no --apply.
//
// Usage: DATABASE_URL=… node scripts/ops/fix247-one-tap-pairs-readonly.js
"use strict";
const { Client } = require("pg");

const SQL = `
  WITH paid AS (
    SELECT g.id, g.org_id, g.donor_id, g.amount, COALESCE(g.cover_fee_amount, 0) AS fee, g.created_at, g.utm_medium = 'express' AS one_tap
      FROM gifts g
     WHERE g.stripe_payment_id IS NOT NULL AND g.amount > 0 AND g.refund_of IS NULL AND g.refunded_in_full IS NOT TRUE
       AND NOT EXISTS (SELECT 1 FROM gifts r WHERE r.org_id = g.org_id AND r.refund_of = g.id)
  )
  SELECT a.org_id, a.donor_id, a.id AS first_gift, b.id AS second_gift, a.amount::text AS first_amount, b.amount::text AS second_amount,
         (a.amount = b.amount OR a.amount - a.fee = b.amount - b.fee) AS same_amount,
         to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS first_at_utc, ROUND(EXTRACT(EPOCH FROM b.created_at - a.created_at) / 60)::int AS minutes_apart,
         CASE WHEN a.one_tap IS TRUE AND b.one_tap IS TRUE THEN 'both one-tap' ELSE 'one was one-tap' END AS how
    FROM paid a JOIN paid b ON b.org_id = a.org_id AND b.donor_id = a.donor_id AND (b.created_at, b.id) > (a.created_at, a.id)
     AND b.created_at <= a.created_at + INTERVAL '1 hour' AND (a.one_tap IS TRUE OR b.one_tap IS TRUE)
   ORDER BY same_amount DESC, a.org_id, a.created_at, a.id, b.id`;

(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL.");
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("BEGIN READ ONLY");
    await c.query("SET LOCAL statement_timeout = '30s'");
    const { rows } = await c.query(SQL);
    await c.query("ROLLBACK");
    const same = rows.filter(r => r.same_amount).length;
    console.log(`${rows.length} ${rows.length === 1 ? "pair" : "pairs"} of online gifts from one person within an hour, at least one of them one-tap. ${same} of the same amount.`);
    if (rows.length) console.table(rows);
    console.log("A pair may be two gifts somebody meant. Ask before refunding one. Nothing was changed.");
  } finally { await c.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
