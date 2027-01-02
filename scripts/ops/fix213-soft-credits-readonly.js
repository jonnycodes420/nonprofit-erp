// scripts/ops/fix213-soft-credits-readonly.js · FIX-213. SOFT CREDITS THAT SHOW MORE THAN WAS KEPT OF THEIR GIFT. READS ONLY.
//
//   DATABASE_URL=... node scripts/ops/fix213-soft-credits-readonly.js [--ids]
//
// One read-only transaction. It prints counts for each organization's id, and with --ids the gift ids. Never a name or an amount.
// Nothing here needs repairing: the first three lines come right by themselves when FIX-213 is live, because a credit is worked
// out from what was kept each time it is read. Run it again after the Ship and the counts are the same, because no record changes.
"use strict";
const { Client } = require("pg");
const KEPT = "(g.amount + COALESCE((SELECT SUM(r.amount) FROM gifts r WHERE r.org_id = g.org_id AND r.refund_of = g.id), 0))";
const NOT_WAITING = "NOT (g.amount_asked_at IS NOT NULL AND g.amount_confirmed_at IS NULL)";
const CREDIT = `SELECT sc.org_id, g.id FROM gift_soft_credits sc JOIN gifts g ON g.id = sc.gift_id AND g.org_id = sc.org_id JOIN donors d ON d.id = sc.donor_id AND d.org_id = sc.org_id AND d.deleted_at IS NULL WHERE g.refund_of IS NULL AND ${NOT_WAITING}`;
const KINDS = {
  "SHOWS TOO MUCH TODAY: a credit still shown on a gift that was given back in full": `${CREDIT} AND ${KEPT} <= 0`,
  "SHOWS TOO MUCH TODAY: a credit bigger than its share of what was kept": `${CREDIT} AND ${KEPT} > 0 AND sc.amount > ROUND(${KEPT} * COALESCE(sc.pct, 100) / 100, 2)`,
  "SHOWS TOO MUCH TODAY: an Owner or program officer credited through their link, on a gift partly or fully given back":
    `SELECT DISTINCT g.org_id, g.id FROM gifts g JOIN donor_relationships k ON k.org_id = g.org_id AND g.donor_id IN (k.donor_id_a, k.donor_id_b) AND k.relationship_type IN ('owner', 'program_officer')
      WHERE g.refund_of IS NULL AND ${NOT_WAITING} AND ${KEPT} < g.amount`,
};
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  await c.query("BEGIN READ ONLY");
  await c.query("SET LOCAL statement_timeout = '60s'");
  for (const [what, sql] of Object.entries(KINDS)) {
    const rows = (await c.query(sql)).rows, by = {};
    for (const r of rows) (by[r.org_id] = by[r.org_id] || []).push(r.id);
    console.log(`${what}: ${rows.length}`);
    for (const [org, ids] of Object.entries(by)) console.log(`   ${org}: ${ids.length}${process.argv.includes("--ids") ? "  " + [...new Set(ids)].join(" ") : ""}`);
  }
  await c.query("ROLLBACK"); await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
