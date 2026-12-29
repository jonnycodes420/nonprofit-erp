#!/usr/bin/env node
// FIX-214 · IS ANY ORGANIZATION PAYING FOR STEWARD TWICE?
//
// Until FIX-214 somebody could finish two signups from Settings. Steward keeps one and the other goes on charging, named
// only in the server's log. This starts from Stripe, with every Steward subscription that could still charge, and says:
//   1. organizations with two or more
//   2. a subscription Steward isn't holding, for an organization that has no other
//   3. a subscription no organization here has, by its id
//   4. organizations with two or more signup pages open at this moment, each of which could still be finished
//
// READ ONLY. The database session is set read-only before the SELECT, Stripe is only listed, and there is no --apply. It
// prints organization and subscription ids, amounts and dates: no names, no emails, no cards, no keys. What to do about
// each is a person's decision, one at a time: ask the organization, then cancel or refund in Stripe.
//
//   DATABASE_URL=… STRIPE_BILLING_SECRET_KEY=… node scripts/ops/fix214-second-subscriptions-readonly.js
// Exits 0 when nothing was found, 1 when something was, 2 when it couldn't read everything.
"use strict";
const path = require("path");
const at = m => { try { return require(m); } catch { return require(path.join(process.cwd(), "node_modules", m)); } };
const { Pool } = at("pg"), Stripe = at("stripe");
const DB = process.env.DATABASE_URL, KEY = process.env.STRIPE_BILLING_SECRET_KEY || process.env.STRIPE_SECRET_KEY;   // as server/billing/stripeKeys.js
if (!DB || !KEY) { console.error("Set DATABASE_URL and STRIPE_BILLING_SECRET_KEY."); process.exit(2); }
const OVER = ["canceled", "incomplete_expired"];
const idOf = v => (v && typeof v === "object" ? v.id : v) || null;
const day = s => (s ? new Date(s * 1000).toISOString().slice(0, 10) : "not known");
const usd = c => "$" + (c / 100).toFixed(2);

async function main() {
  const api = process.env.TEST_MODE === "1" && process.env.STRIPE_BILLING_API_BASE ? new URL(process.env.STRIPE_BILLING_API_BASE) : null;   // tests only
  const stripe = new Stripe(KEY, api ? { host: api.hostname, port: api.port, protocol: "http" } : {});
  const local = /localhost|127\.0\.0\.1/.test(DB);
  const pool = new Pool({ connectionString: DB, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  try {
    const c = await pool.connect();
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const orgs = (await c.query("SELECT id, stripe_subscription_id AS held, stripe_customer_id AS a, stripe_customer_id_test AS b FROM orgs")).rows;
    c.release();
    console.log(`Stripe ${/_live_/.test(KEY) ? "live" : "test"} mode. READ ONLY: nothing is changed and nothing is sent.\n`);
    const byId = new Map(orgs.map(o => [o.id, o])), byCustomer = new Map(), byHeld = new Map(orgs.filter(o => o.held).map(o => [o.held, o]));
    for (const o of orgs) for (const x of [o.a, o.b]) if (x) byCustomer.set(x, o);
    const whose = x => byHeld.get(x.id) || byId.get((x.metadata || {}).orgId) || byCustomer.get(idOf(x.customer)) || null;
    const mine = new Map(); let read = 0; const nobody = [];
    for await (const s of stripe.subscriptions.list({ status: "all", limit: 100 })) {
      if (OVER.includes(s.status)) continue;
      read++;
      const o = whose(s);
      if (!o) { nobody.push(s); continue; }
      if (!mine.has(o.id)) mine.set(o.id, []);
      mine.get(o.id).push(s);
    }
    const line = async (s, held) => {
      const items = (s.items && s.items.data) || [], cents = items.reduce((n, i) => n + ((i.price && i.price.unit_amount) || 0) * (i.quantity || 1), 0);
      const r = (items[0] && items[0].price && items[0].price.recurring) || {}, next = s.status === "trialing" ? s.trial_end : s.current_period_end || (items[0] && items[0].current_period_end);
      let paid = 0; for await (const i of stripe.invoices.list({ subscription: s.id, status: "paid", limit: 100 })) paid += i.amount_paid || 0;
      return `    ${s.id}  ${usd(cents)} a ${r.interval || "period"}  ${s.status}${s.cancel_at_period_end ? ", ending" : ""}  next ${day(next)}  paid so far ${usd(paid)}  ${held === s.id ? "Steward holds this one" : "Steward doesn't hold this one"}`;
    };
    let two = 0, loose = 0, pages = 0;
    for (const [id, list] of mine) {
      const held = byId.get(id).held;
      if (list.length < 2 && list[0].id === held) continue;
      if (list.length > 1) { two++; console.log(`${id}: ${list.length} subscriptions`); } else { loose++; console.log(`${id}: one Steward isn't holding`); }
      for (const s of list) console.log(await line(s, held));
    }
    for (const s of nobody) { console.log("No organization in Steward has this one:"); console.log(await line(s, null)); }
    const open = new Map();
    for await (const s of stripe.checkout.sessions.list({ status: "open", limit: 100 })) {
      if (s.mode !== "subscription") continue;
      const o = byId.get((s.metadata || {}).orgId) || byCustomer.get(idOf(s.customer));
      if (o) open.set(o.id, (open.get(o.id) || 0) + 1);
    }
    for (const [id, n] of open) if (n > 1) { pages++; console.log(`${id}: ${n} signup pages open now`); }
    console.log(`\nRead ${read} subscriptions that could still charge.`);
    console.log(`Organizations with two or more: ${two}`);
    console.log(`Organizations whose only one Steward isn't holding: ${loose}`);
    console.log(`Organizations with two or more signup pages open now: ${pages}`);
    console.log(`Subscriptions that belong to no organization here: ${nobody.length}`);
    process.exitCode = two + loose + pages + nobody.length ? 1 : 0;
  } finally { await pool.end(); }
}
main().catch(e => { console.error("Not finished: " + e.message); process.exit(2); });
