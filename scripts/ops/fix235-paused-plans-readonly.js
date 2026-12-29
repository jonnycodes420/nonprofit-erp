#!/usr/bin/env node
// FIX-235 · PAUSED MONTHLY GIFTS THAT CAN STILL BE CHARGED, AND CARD CHANGES THAT MAY HAVE CHARGED ONE.
//
// Until FIX-235 a donor's new card paid a late invoice without asking whether the gift was stopped or paused. And a gift
// paused while late before FIX-199 kept that invoice, which Stripe goes on trying with no card change at all. This lists:
//   1. paused in Steward, with an unpaid invoice Stripe is still trying: it can be charged as it is
//   2. running or late in Steward, paused in Stripe (its collection, or the plan itself): the two disagree
//   3. a card changed while the gift was stopped or paused, and a gift saved from it within a day: it may have been charged
//
// READ ONLY. The database session is set read-only before the SELECTs, Stripe is only read, and there is no --apply. It
// prints counts and plan ids: no names, no amounts, no emails, no keys. What to do about each one is a person's decision.
//
//   DATABASE_URL=… STRIPE_SECRET_KEY=… node scripts/ops/fix235-paused-plans-readonly.js
"use strict";
const { Pool } = require("pg");
const Stripe = require("stripe");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL, KEY = process.env.STRIPE_SECRET_KEY;
if (!DB_URL || !KEY) { console.error("Set DATABASE_URL and STRIPE_SECRET_KEY."); process.exit(1); }

const PLANS = `SELECT rs.id, rs.status, rs.stripe_subscription_id AS sub, o.stripe_account_id AS acct FROM recurring_subscriptions rs JOIN orgs o ON o.id = rs.org_id
    WHERE rs.status IN ('paused','active','recovered','past_due','recovering') AND rs.stripe_subscription_id IS NOT NULL ORDER BY rs.id`;
// What the gift was at the moment its card changed: its last stop, pause, restart or recovery before then. A gift saved from
// it carries the plan; one from before Steward kept that is taken by its person and its Stripe payment.
const CHANGED = `SELECT DISTINCT rs.id FROM payment_recovery_events e
    JOIN recurring_subscriptions rs ON rs.org_id = e.org_id AND rs.stripe_subscription_id = e.subscription_id
    LEFT JOIN LATERAL (SELECT l.kind FROM recurring_change_log l WHERE l.org_id = rs.org_id AND l.subscription_id = rs.id AND l.created_at <= e.created_at
        AND (l.kind IN ('created','paused','resumed','recovered') OR l.kind LIKE 'canceled%') ORDER BY l.created_at DESC, l.id DESC LIMIT 1) was ON TRUE
    WHERE e.type = 'card_updated' AND (was.kind = 'paused' OR was.kind LIKE 'canceled%' OR (rs.status = 'canceled' AND rs.canceled_at <= e.created_at))
      AND EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = rs.org_id AND g.created_at BETWEEN e.created_at - INTERVAL '1 minute' AND e.created_at + INTERVAL '1 day'
        AND (g.recurring_subscription_id = rs.id OR (g.recurring_subscription_id IS NULL AND g.donor_id = rs.donor_id AND g.stripe_payment_id IS NOT NULL)))
    ORDER BY rs.id`;

async function main() {
  const api = process.env.STRIPE_API_BASE ? new URL(process.env.STRIPE_API_BASE) : null;   // a local mock, as the server's
  const stripe = new Stripe(KEY, api ? { host: api.hostname, port: api.port, protocol: api.protocol.replace(":", "") } : {});
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  let plans, changed;
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes, nothing sent)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    plans = (await c.query(PLANS)).rows;
    changed = (await c.query(CHANGED)).rows.map(r => r.id);
  } finally { c.release(); await pool.end(); }
  const tried = [], apart = [], unread = [];
  for (const p of plans) {
    if (!p.acct) { unread.push(`${p.id}  its organization has no Stripe account on file`); continue; }
    try {
      if (p.status === "paused") {
        const open = (await stripe.invoices.list({ subscription: p.sub, status: "open", limit: 100 }, { stripeAccount: p.acct })).data;
        if (open.some(i => i.auto_advance)) tried.push(p.id);
      } else {
        const s = await stripe.subscriptions.retrieve(p.sub, {}, { stripeAccount: p.acct });
        if (s.pause_collection || s.status === "paused") apart.push(p.id);
      }
    } catch (e) { unread.push(`${p.id}  ${e.code || e.type || "error"}`); }
  }
  const show = (title, ids) => { console.log(`${title}: ${ids.length}`); ids.forEach(i => console.log(`   ${i}`)); };
  show("1. Paused in Steward, with an unpaid invoice Stripe is still trying", tried);
  show("2. Running or late in Steward, paused in Stripe", apart);
  show("3. Card changed while stopped or paused, and a gift saved within a day", changed);
  show("4. Stripe couldn't be read", unread);
  console.log(`\n${plans.length} plans read, ${plans.filter(p => p.status === "paused").length} of them paused. Nothing was changed.`);
}
main().catch(e => { console.error(e.code || e.type || e.message); process.exit(1); });
