// scripts/ops/fix205-doubled-refunds-readonly.js · FIX-205. REFUNDS THAT MAY BE WRITTEN DOWN TWICE. READS ONLY.
//
//   DATABASE_URL=... node scripts/ops/fix205-doubled-refunds-readonly.js [--ids]
//
// One read-only transaction. It prints counts for each organization's id, and with --ids the gift ids. Never a name or an
// amount. It says "look at these", not "these are wrong": only Stripe or a person can say how much really went back.
"use strict";
const { Client } = require("pg");
// What the gift was when it came in is on its signal (person_signals, from Dec 17 2026; an older gift has none and isn't judged).
const CARD = sign => `SELECT g.org_id, g.id FROM gifts g JOIN person_signals s ON s.org_id = g.org_id AND s.kind = 'gift.recorded' AND s.source_id = g.id
      WHERE g.stripe_payment_id IS NOT NULL AND EXISTS (SELECT 1 FROM gifts r WHERE r.org_id = g.org_id AND r.refund_of = g.id)
        AND (s.facts->>'cents')::numeric - COALESCE((SELECT SUM(f.cents) FROM gift_refund_facts f WHERE f.org_id = g.org_id AND f.gift_id = g.id AND f.reversed_at IS NULL), 0) ${sign} ROUND(g.amount * 100)`;
const KINDS = {
  "more refunded than the gift":
    `SELECT g.org_id, g.id FROM gifts g JOIN gifts r ON r.org_id = g.org_id AND r.refund_of = g.id WHERE g.amount > 0 GROUP BY g.org_id, g.id, g.amount HAVING -SUM(ROUND(r.amount * 100)) > ROUND(g.amount * 100)`,
  "a refund whose gift is gone":
    `SELECT DISTINCT r.org_id, r.refund_of AS id FROM gifts r WHERE r.refund_of IS NOT NULL AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id = r.refund_of AND g.org_id = r.org_id)`,
  "a card gift whose refund came off twice (it is smaller than it was, less what Stripe took off)": CARD(">"),
  "a card gift refunded in Steward and in Stripe, amount as expected":   // often right; two of them may be one refund
    `${CARD("<=")} AND EXISTS (SELECT 1 FROM gift_refund_facts f WHERE f.org_id = g.org_id AND f.gift_id = g.id AND f.reversed_at IS NULL)`,
  "the same refund twice within an hour":
    `SELECT DISTINCT a.org_id, a.refund_of AS id FROM gifts a JOIN gifts b ON b.org_id = a.org_id AND b.refund_of = a.refund_of AND b.id > a.id AND b.amount = a.amount
        AND ABS(EXTRACT(EPOCH FROM b.created_at - a.created_at)) < 3600 WHERE a.refund_of IS NOT NULL AND a.import_id IS NULL AND b.import_id IS NULL`,
};
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  await c.query("BEGIN READ ONLY");
  await c.query("SET LOCAL statement_timeout = '60s'");
  const all = new Set();
  for (const [what, sql] of Object.entries(KINDS)) {
    const rows = (await c.query(sql)).rows, by = {};
    for (const r of rows) { (by[r.org_id] = by[r.org_id] || []).push(r.id); all.add(r.org_id + " " + r.id); }
    console.log(`${what}: ${rows.length}`);
    for (const [org, ids] of Object.entries(by)) console.log(`   ${org}: ${ids.length}${process.argv.includes("--ids") ? "  " + ids.join(" ") : ""}`);
  }
  console.log(`gifts to look at, each once: ${all.size}`);
  await c.query("ROLLBACK"); await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
