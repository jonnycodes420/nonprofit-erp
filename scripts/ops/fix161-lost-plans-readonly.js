#!/usr/bin/env node
// FIX-161 · PLANS STEWARD LOST TRACK OF, COUNTED BY ORG. For the plans that were lost before FIX-161.
//
// Until FIX-161, emptying the Trash (by hand, or the 30-day clear-out) took a running plan's row away while Stripe went on
// charging the card. Parts 1 to 3 read the database: who is in the Trash now with a plan that can still charge, and the
// change-log lines whose plan row is gone (a clue, not proof). Part 4 asks Stripe, for each connected account, for the plans
// that can still charge, and counts the ones Steward has no row of. Part 4 is the real answer.
//
// READ ONLY. The database session is set read-only before the first SELECT, and Stripe is only ever listed. There is no --apply.
// It prints org ids, counts, dollars and Stripe plan ids: no names, no emails, no keys. Canceling a plan is a person's decision.
//
//   DATABASE_URL=... node scripts/ops/fix161-lost-plans-readonly.js              the database only
//   DATABASE_URL=... STRIPE_SECRET_KEY=... node scripts/ops/fix161-lost-plans-readonly.js --stripe
"use strict";
const { Pool } = require("pg");
const Stripe = require("stripe");
const { dbHost } = require("../lib/dbHost");
const { IN_TRASH } = require("../../shared/numbers/trash");
const { CAN_CHARGE } = require("../../shared/numbers/recurringPlans");
const DB_URL = process.env.DATABASE_URL, ASK = process.argv.includes("--stripe");
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
if (ASK && !process.env.STRIPE_SECRET_KEY) { console.error("--stripe needs STRIPE_SECRET_KEY."); process.exit(1); }

const HELD = `SELECT s.org_id, COUNT(*)::int AS plans, COALESCE(SUM(s.amount),0)::numeric(14,2) AS dollars, MIN(d.deleted_at + INTERVAL '30 days')::date::text AS first_leaves
  FROM recurring_subscriptions s JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id WHERE ${CAN_CHARGE("s", { cardTable: true })} AND d.is_sample IS NOT TRUE AND ${IN_TRASH("d")} GROUP BY s.org_id ORDER BY s.org_id`;
const ONLY = `SELECT d.org_id, COUNT(*)::int AS people FROM donors d WHERE d.is_sample IS NOT TRUE AND ${IN_TRASH("d")} AND COALESCE(d.stripe_subscription_id,'') <> '' AND COALESCE(d.stripe_subscription_status,'active') NOT IN ('canceled','cancelled')
   AND NOT EXISTS (SELECT 1 FROM recurring_subscriptions x WHERE x.org_id = d.org_id AND x.stripe_subscription_id = d.stripe_subscription_id) GROUP BY d.org_id ORDER BY d.org_id`;
const CLUE = `WITH last AS (SELECT DISTINCT ON (l.org_id, l.subscription_id) l.org_id, l.subscription_id, l.kind, l.created_at FROM recurring_change_log l
     WHERE l.subscription_id IS NOT NULL ORDER BY l.org_id, l.subscription_id, l.created_at DESC, l.id DESC)
  SELECT last.org_id, COUNT(*)::int AS plans, MAX(last.created_at)::date::text AS newest FROM last JOIN orgs o ON o.id = last.org_id
   WHERE last.kind NOT LIKE 'canceled%' AND NOT EXISTS (SELECT 1 FROM recurring_subscriptions s WHERE s.id = last.subscription_id) GROUP BY last.org_id ORDER BY last.org_id`;

const n = (k, one, many = one + "s") => `${k} ${k === 1 ? one : many}`;
const day = t => (t ? new Date(t * 1000).toISOString().slice(0, 10) : "not known");
const periodEnd = s => s.current_period_end || (((s.items && s.items.data) || [])[0] || {}).current_period_end || null;   // newer Stripe answers keep it on the item
function planLine(s) {
  const items = (s.items && s.items.data) || [];
  const cents = items.reduce((sum, i) => sum + ((i.price && i.price.unit_amount) || 0) * (i.quantity || 1), 0);
  const per = (items[0] && items[0].price && items[0].price.recurring) || {};
  const every = per.interval_count > 1 ? `every ${per.interval_count} ${per.interval}s` : `a ${per.interval || "period"}`;
  return `      ${s.id}  $${(cents / 100).toFixed(2)} ${every}  ${s.pause_collection ? "paused" : s.status}  next charge ${day(periodEnd(s))}${s.cancel_at ? `, set to end ${day(s.cancel_at)}` : ""}`;
}
async function askStripe(c) {
  const u = process.env.STRIPE_API_BASE ? new URL(process.env.STRIPE_API_BASE) : null;
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, u ? { host: u.hostname, port: u.port, protocol: u.protocol.replace(":", "") } : {});
  const orgs = (await c.query("SELECT id, stripe_account_id FROM orgs WHERE COALESCE(stripe_account_id,'') <> '' ORDER BY id")).rows;
  let lost = 0, unread = 0;
  for (const o of orgs) {
    const mine = [], theirs = [];
    try {
      for (const status of ["active", "past_due", "unpaid", "trialing"]) {
        for await (const s of stripe.subscriptions.list({ status, limit: 100 }, { stripeAccount: o.stripe_account_id })) {
          if (s.cancel_at_period_end || (s.cancel_at && periodEnd(s) && s.cancel_at <= periodEnd(s))) continue;   // it ends with the time already paid for: it won't charge again
          const known = (await c.query("SELECT 1 FROM recurring_subscriptions WHERE stripe_subscription_id = $1", [s.id])).rowCount;
          if (!known) (s.metadata && s.metadata.org_id === o.id ? mine : theirs).push(s);
        }
      }
    } catch (e) { unread++; console.log(`  ${o.id}  Stripe couldn't be read (${e.code || e.type || "error"}). Not counted.`); continue; }
    if (mine.length) { lost += mine.length; console.log(`  ${o.id}  ${n(mine.length, "lost plan")}`); mine.forEach(s => console.log(planLine(s))); }
    if (theirs.length) console.log(`  ${o.id}  ${theirs.length} more that Steward didn't start (made in Stripe itself). Not counted as lost.`);
  }
  console.log(`  ${n(orgs.length, "connected account")}, ${n(lost, "lost plan")}${unread ? `, ${n(unread, "account")} not read` : ""}`);
}
async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 }), c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}\nMODE: READ ONLY (no writes, nothing sent)\n`);
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const list = async (title, sql, line) => {
      const rows = (await c.query(sql)).rows; console.log(title);
      rows.forEach(r => console.log("  " + r.org_id + "  " + line(r))); if (!rows.length) console.log("  none");
    };
    await list("1. In the Trash now, with a plan that can still charge:", HELD, r => `${n(r.plans, "plan")}, $${r.dollars} a charge in all. The first one's 30 days end on ${r.first_leaves}`);
    await list("2. In the Trash now, with a plan written only on their own record:", ONLY, r => n(r.people, "person", "people"));
    await list("3. A clue: plans in the change log, never canceled there, whose row is gone:", CLUE, r => `${n(r.plans, "plan")}, the newest line ${r.newest}`);
    console.log("4. Plans Stripe can still charge that Steward has no row of:");
    if (ASK) await askStripe(c); else console.log("  not asked. Run again with --stripe.");
    console.log("\nNothing was changed.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.code || e.message); process.exit(1); });
