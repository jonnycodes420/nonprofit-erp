#!/usr/bin/env node
// FIX-93 · ONLINE GIFTS AND RUNNING PLANS THAT LANDED ON A PERSON ALREADY IN THE TRASH, COUNTED BY ORG.
//
// Until FIX-93 the Stripe webhook found a person by email without asking whether they were in the Trash, so a gift could be
// taken and then show nowhere. This counts what is already there: per org, the online gifts that arrived after their person
// went to the Trash, and the plans still running on somebody in the Trash, with dollars.
//
// READ ONLY. The session is set read-only before the SELECTs; it never writes and has no --apply. It prints org ids, counts
// and dollars: no names and no emails. Bringing somebody back is a person's decision, on the Stripe card's own list.
//
//   DATABASE_URL=… node scripts/ops/fix93-gifts-in-trash-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { IN_TRASH } = require("../../shared/numbers/trash");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }

const GIFTS = `SELECT g.org_id, COUNT(*)::int AS gifts, COALESCE(SUM(g.amount), 0)::numeric(14,2) AS dollars, COUNT(DISTINCT d.id)::int AS people,
    COUNT(*) FILTER (WHERE g.recurring_subscription_id IS NOT NULL)::int AS monthly
  FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
 WHERE g.stripe_payment_id IS NOT NULL AND g.refund_of IS NULL AND COALESCE(g.is_sample, false) = false AND ${IN_TRASH("d")} AND g.created_at > d.deleted_at
 GROUP BY g.org_id ORDER BY g.org_id`;
const PLANS = `SELECT s.org_id, COUNT(*)::int AS plans, COALESCE(SUM(s.amount), 0)::numeric(14,2) AS dollars, COUNT(*) FILTER (WHERE s.created_at > d.deleted_at)::int AS started_after
  FROM recurring_subscriptions s JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id
 WHERE s.status IN ('active', 'past_due', 'recovering', 'recovered') AND s.stripe_subscription_id IS NOT NULL AND ${IN_TRASH("d")}
 GROUP BY s.org_id ORDER BY s.org_id`;

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const gifts = (await c.query(GIFTS)).rows, plans = (await c.query(PLANS)).rows;
    console.log("1. Online gifts that arrived after their person went to the Trash:");
    for (const r of gifts) console.log(`  ${r.org_id}  ${r.gifts} gifts, $${r.dollars}, ${r.people} people (${r.monthly} from a plan)`);
    if (!gifts.length) console.log("  none");
    console.log("2. Plans still running on somebody in the Trash:");
    for (const r of plans) console.log(`  ${r.org_id}  ${r.plans} plans, $${r.dollars} a charge in all (${r.started_after} started after they went to the Trash)`);
    if (!plans.length) console.log("  none");
    console.log("\nNothing was changed. A plan listed here moves to a live person with its next charge; a gift listed here comes back");
    console.log("when somebody brings its person back (Settings, Connections, Stripe, the line about people deleted since).");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
