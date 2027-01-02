// scripts/ops/fix207-disputes-readonly.js · FIX-207. GIFTS A CARD DISPUTE MAY HAVE LEFT WRONG. READS ONLY.
//
//   DATABASE_URL=... node scripts/ops/fix207-disputes-readonly.js [--ids]
//
// One read-only transaction. It prints counts for each organization's id, and with --ids the gift ids and the dispute's id in
// Stripe. Never a name or an amount. It says "look at these", not "these are wrong": only Stripe knows what the bank kept.
"use strict";
const { Client } = require("pg");
const SNAP = "(v.gift_snapshot->>'id')";
const REFUNDED = id => `(EXISTS (SELECT 1 FROM gifts r WHERE r.org_id = x.org_id AND r.refund_of = ${id}) OR EXISTS (SELECT 1 FROM gift_refund_facts f WHERE f.org_id = x.org_id AND f.gift_id = ${id} AND f.source = 'stripe_refund' AND f.reversed_at IS NULL))`;
const BACK = `SELECT x.org_id, x.id, NULL AS dispute FROM gifts x WHERE x.refund_of IS NULL AND x.dispute_status = 'won' AND x.disputed_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM interactions i WHERE i.org_id = x.org_id AND i.donor_id = x.donor_id AND i.note LIKE 'Dispute WON on appeal%')`;
const KINDS = {
  "WRONG NOW: a refund left behind when its gift was lost (the donor's total is too low by it)":
    `SELECT DISTINCT v.org_id, ${SNAP} AS id, v.dispute_id AS dispute FROM dispute_reversals v JOIN gifts r ON r.org_id = v.org_id AND r.refund_of = ${SNAP} WHERE NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id = ${SNAP})`,
  "look: a gift put back after a loss, and part of it had been refunded (did the bank give back all of it, or only the refund?)": `${BACK} AND ${REFUNDED("x.id")}`,
  "look: any other gift put back after a loss (its soft credits and family letters went with it)": `${BACK} AND NOT ${REFUNDED("x.id")}`,
  "look: a gift removed by a lost dispute (did the bank take all of it?)":
    `SELECT v.org_id, ${SNAP} AS id, v.dispute_id AS dispute FROM dispute_reversals v WHERE NOT EXISTS (SELECT 1 FROM gifts g WHERE g.id = ${SNAP})`,
  "WRONG NOW: the loss began and never finished (the gift still counts)":
    `SELECT v.org_id, ${SNAP} AS id, v.dispute_id AS dispute FROM dispute_reversals v JOIN gifts g ON g.id = ${SNAP} AND g.org_id = v.org_id WHERE COALESCE(g.dispute_status, '') <> 'won'`,
  "WRONG NOW: one loss kept twice for QuickBooks":
    `SELECT org_id, gift_id AS id, NULL AS dispute FROM gift_refund_facts WHERE source = 'stripe_dispute' AND reversed_at IS NULL GROUP BY org_id, gift_id HAVING COUNT(*) > 1`,
  "look: a dispute still open after 120 days (was it decided and never told?)":
    `SELECT org_id, id, NULL AS dispute FROM gifts WHERE dispute_status IN ('needs_response', 'under_review') AND disputed_at < NOW() - INTERVAL '120 days'`,
};
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  await c.query("BEGIN READ ONLY");
  await c.query("SET LOCAL statement_timeout = '60s'");
  const all = new Set();
  for (const [what, sql] of Object.entries(KINDS)) {
    const rows = (await c.query(sql)).rows, by = {};
    for (const r of rows) { (by[r.org_id] = by[r.org_id] || []).push(r.id + (r.dispute ? ` (${r.dispute})` : "")); all.add(r.org_id + " " + r.id); }
    console.log(`${what}: ${rows.length}`);
    for (const [org, ids] of Object.entries(by)) console.log(`   ${org}: ${ids.length}${process.argv.includes("--ids") ? "  " + ids.join(" ") : ""}`);
  }
  console.log(`gifts to look at, each once: ${all.size}`);
  await c.query("ROLLBACK"); await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
