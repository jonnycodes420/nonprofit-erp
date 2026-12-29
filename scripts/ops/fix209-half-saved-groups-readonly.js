#!/usr/bin/env node
// FIX-209 · GROUPS IN "ROWS THAT MAY NOT BE GIFTS" THAT WERE CUT OFF PARTWAY, COUNTED BY ORG.
//
// Until FIX-209 a decision on a group saved each row by itself and settled people's totals at the end. A deploy in the
// middle (or a row with no date) left the first rows decided, their people's totals and donor role as they were, and no Undo.
// This counts what is already there. It repairs nothing: if a count isn't 0, that is a step of its own.
//
// READ ONLY. The session is set read-only before the SELECTs; it never writes and has no --apply. It prints org ids, counts
// and dollars: no names and no emails.
//
//   DATABASE_URL=… node scripts/ops/fix209-half-saved-groups-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { storedTotalsDiff } = require("../../shared/numbers/donorTotals");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

const ORGS = `SELECT org_id, COUNT(*)::int AS rows, COUNT(DISTINCT batch_id)::int AS groups, COUNT(*) FILTER (WHERE batch_id IS NULL)::int AS alone
  FROM insight_reviews WHERE decision IN ('not_gift', 'partly') GROUP BY org_id ORDER BY org_id`;
const PEOPLE = `SELECT DISTINCT donor_id AS id FROM insight_reviews WHERE org_id = $1 AND decision IN ('not_gift', 'partly') AND donor_id IS NOT NULL`;
// Their last gift went with a group, and they still stand as a donor.
const ROLE = `SELECT COUNT(DISTINCT d.id)::int AS n FROM donors d JOIN insight_reviews r ON r.org_id = d.org_id AND r.donor_id = d.id
 WHERE d.org_id = $1 AND d.deleted_at IS NULL AND d.erased_at IS NULL AND r.decision = 'not_gift' AND r.batch_id IS NOT NULL
   AND d.person_types @> '["donor"]'::jsonb AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id)`;
// A gift split between funds, marked Partly a gift, whose fund lines still add up to the old amount.
const FUNDS = `SELECT COUNT(*)::int AS n FROM insight_reviews r JOIN gifts g ON g.org_id = r.org_id AND g.id = r.gift_id
 WHERE r.org_id = $1 AND r.decision = 'partly' AND EXISTS (SELECT 1 FROM gift_fund_lines l WHERE l.org_id = r.org_id AND l.gift_id = g.id)
   AND (SELECT SUM(l.amount) FROM gift_fund_lines l WHERE l.org_id = r.org_id AND l.gift_id = g.id) <> g.amount`;
// A refund whose gift was marked Not a gift, so the refund stands alone.
const REFUNDS = `SELECT COUNT(*)::int AS n FROM gifts x JOIN insight_reviews r ON r.org_id = x.org_id AND r.gift_id = x.refund_of
 WHERE x.org_id = $1 AND r.decision = 'not_gift' AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = x.org_id AND g.id = x.refund_of)`;

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  const read = async (sql, params) => (await c.query(sql, params)).rows;
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const orgs = await read(ORGS);
    if (!orgs.length) console.log("No row has been marked Not a gift or Partly a gift. Nothing to look at.");
    let found = 0;
    for (const o of orgs) {
      const theirs = new Set((await read(PEOPLE, [o.org_id])).map(r => r.id));
      const off = (await storedTotalsDiff(read, o.org_id)).filter(r => theirs.has(r.id));
      const cents = off.reduce((n, r) => n + Math.round(Number(r.stored_total || 0) * 100) - Math.round(Number(r.total || 0) * 100), 0);
      const [role] = await read(ROLE, [o.org_id]);
      const [funds] = await read(FUNDS, [o.org_id]);
      const [refunds] = await read(REFUNDS, [o.org_id]);
      found += off.length + role.n + funds.n + refunds.n;
      console.log(`${o.org_id}  ${o.rows} rows decided (${o.groups} groups, ${o.alone} by themselves)`);
      console.log(`  1. people whose stored totals don't match their gifts: ${off.length} (giving shown is off by $${(cents / 100).toFixed(2)})`);
      console.log(`  2. people with no gift left who still stand as a donor: ${role.n}`);
      console.log(`  3. gifts split between funds whose fund lines don't add up to the gift: ${funds.n}`);
      console.log(`  4. refunds left without their gift: ${refunds.n}`);
    }
    console.log(found ? "\nNothing was changed. Something was left half saved: mending it is a step of its own." : "\nNothing was changed. Nobody was hit.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
