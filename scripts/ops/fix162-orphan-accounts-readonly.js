#!/usr/bin/env node
// FIX-162 · STRIPE ACCOUNTS NO ORGANIZATION HAS, WITH PLANS THAT CAN STILL CHARGE A CARD.
//
// Until FIX-162 an organization could be deleted for good while a monthly plan ran on its Stripe account. FIX-161's script
// goes through Steward's organizations, so it can't see those. This one starts from Stripe, with every account connected
// to the platform:
//   1. accounts no organization has, and the plans on them that can still charge
//   2. organizations with a Stripe account and nobody who can sign in, which is what a delete that stopped halfway left
//      (some were simply never handed over: the count of plans tells them apart)
//
// READ ONLY. The database session is set read-only before the SELECTs, Stripe is only listed, and there is no --apply. It
// prints account, organization and plan ids, amounts and dates: no names, no emails, no keys. What to do about each plan is
// a person's decision, one at a time: ask the nonprofit, and cancel it in the platform's Stripe only if they want it stopped.
//
//   DATABASE_URL=… STRIPE_SECRET_KEY=… node scripts/ops/fix162-orphan-accounts-readonly.js
"use strict";
const { Pool } = require("pg");
const Stripe = require("stripe");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL, KEY = process.env.STRIPE_SECRET_KEY;
if (!DB_URL || !KEY) { console.error("Set DATABASE_URL and STRIPE_SECRET_KEY."); process.exit(1); }

const CAN_CHARGE = ["active", "past_due", "unpaid", "trialing"];
const day = s => (s ? new Date(s * 1000).toISOString().slice(0, 10) : "not known");
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

function planLine(s) {
  const items = (s.items && s.items.data) || [];
  const cents = items.reduce((sum, i) => sum + ((i.price && i.price.unit_amount) || 0) * (i.quantity || 1), 0);
  const r = (items[0] && items[0].price && items[0].price.recurring) || {};
  const every = r.interval_count > 1 ? `every ${r.interval_count} ${r.interval}s` : `a ${r.interval || "period"}`;
  const next = s.current_period_end || (items[0] && items[0].current_period_end);
  return `      ${s.id}  $${(cents / 100).toFixed(2)} ${every}  ${s.pause_collection ? "paused" : s.status}  next charge ${day(next)}`;
}
async function plansOn(stripe, account) {
  const out = [];
  for (const status of CAN_CHARGE)
    for await (const s of stripe.subscriptions.list({ status, limit: 100 }, { stripeAccount: account }))
      if (!s.cancel_at_period_end) out.push(planLine(s));   // one that is ending won't charge again
  return out;
}

async function main() {
  const api = process.env.STRIPE_API_BASE ? new URL(process.env.STRIPE_API_BASE) : null;   // a local mock, as the server's
  const stripe = new Stripe(KEY, api ? { host: api.hostname, port: api.port, protocol: api.protocol.replace(":", "") } : {});
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes, nothing sent)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const known = new Set((await c.query("SELECT stripe_account_id AS a FROM orgs WHERE COALESCE(stripe_account_id, '') <> ''")).rows.map(r => r.a));
    let accounts = 0, orphans = 0, plans = 0, unread = 0;
    const show = async (label, account) => {
      try {
        const found = await plansOn(stripe, account);
        plans += found.length;
        console.log(`  ${label}  ${plural(found.length, "plan")} that can still charge`);
        found.forEach(l => console.log(l));
      } catch (e) { unread++; console.log(`  ${label}  Stripe couldn't be read (${e.code || e.type || "error"}). Not counted.`); }
    };
    console.log("1. Stripe accounts no organization has:");
    for await (const a of stripe.accounts.list({ limit: 100 })) {
      accounts++;
      if (known.has(a.id)) continue;
      orphans++;
      await show(`${a.id}  made ${day(a.created)}`, a.id);
    }
    if (!orphans) console.log("  none");
    console.log("2. Organizations with a Stripe account and nobody who can sign in:");
    const empty = (await c.query(`SELECT o.id, o.stripe_account_id AS a FROM orgs o WHERE COALESCE(o.stripe_account_id, '') <> ''
        AND NOT EXISTS (SELECT 1 FROM users u WHERE u.org_id = o.id AND u.deactivated_at IS NULL) ORDER BY o.id`)).rows;
    for (const o of empty) await show(o.id, o.a);
    if (!empty.length) console.log("  none");
    console.log(`\n${plural(accounts, "Stripe account")} read, ${plural(plans, "plan")} to look at${unread ? `, ${plural(unread, "account")} not read` : ""}. Nothing was changed.`);
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.code || e.type || e.message); process.exit(1); });
