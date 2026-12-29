#!/usr/bin/env node
// FIX-199 · MONTHLY GIFTS STEWARD CALLS CANCELED THAT STRIPE COULD STILL CHARGE.
//
// Until FIX-199 turning off automatic renewal said "Saved" when Stripe had refused, a late gift that was canceled kept its
// unpaid invoice being tried until the period ended, and a cancel took effect only then. This asks Stripe about every plan
// Steward calls canceled:
//   1. still running       nothing tells Stripe to stop it: the card is charged again
//   2. an unpaid invoice   it ends by itself, but a payment that failed is still being tried
//
// READ ONLY. The database session is set read-only before the SELECT, Stripe is only read, and there is no --apply. It prints
// counts and plan ids: no names, no amounts, no emails, no keys. What to do about each one is a person's decision: open the
// plan in the platform's Stripe, and end it there.
//
//   DATABASE_URL=… STRIPE_SECRET_KEY=… node scripts/ops/fix199-stopped-plans-readonly.js
"use strict";
const { Pool } = require("pg");
const Stripe = require("stripe");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL, KEY = process.env.STRIPE_SECRET_KEY;
if (!DB_URL || !KEY) { console.error("Set DATABASE_URL and STRIPE_SECRET_KEY."); process.exit(1); }

const ENDED = ["canceled", "incomplete_expired"];

async function main() {
  const api = process.env.STRIPE_API_BASE ? new URL(process.env.STRIPE_API_BASE) : null;   // a local mock, as the server's
  const stripe = new Stripe(KEY, api ? { host: api.hostname, port: api.port, protocol: api.protocol.replace(":", "") } : {});
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  let plans;
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes, nothing sent)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    plans = (await c.query(`SELECT rs.id, rs.stripe_subscription_id AS sub, o.stripe_account_id AS acct FROM recurring_subscriptions rs JOIN orgs o ON o.id = rs.org_id
        WHERE rs.status = 'canceled' AND rs.stripe_subscription_id IS NOT NULL ORDER BY rs.id`)).rows;
  } finally { c.release(); await pool.end(); }
  const running = [], tried = [], unread = [];
  let ended = 0, ending = 0;
  for (const p of plans) {
    if (!p.acct) { unread.push(`${p.id}  its organization has no Stripe account on file`); continue; }
    try {
      const s = await stripe.subscriptions.retrieve(p.sub, {}, { stripeAccount: p.acct });
      const open = (await stripe.invoices.list({ subscription: p.sub, status: "open", limit: 100 }, { stripeAccount: p.acct })).data.filter(i => i.auto_advance);
      if (ENDED.includes(s.status)) ended++;
      else if (!s.cancel_at_period_end) running.push(p.id);
      else if (open.length) tried.push(p.id);
      else ending++;
    } catch (e) { unread.push(`${p.id}  ${e.code || e.type || "error"}`); }
  }
  const show = (title, ids) => { console.log(`${title}: ${ids.length}`); ids.forEach(i => console.log(`   ${i}`)); };
  show("1. Canceled in Steward, still running in Stripe", running);
  show("2. Canceled and ending by itself, with an unpaid invoice still being tried", tried);
  show("3. Stripe couldn't be read", unread);
  console.log(`\n${plans.length} canceled plans read. ${ended} have ended in Stripe, ${ending} end by themselves with nothing more to charge. Nothing was changed.`);
}
main().catch(e => { console.error(e.code || e.type || e.message); process.exit(1); });
