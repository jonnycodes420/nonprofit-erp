#!/usr/bin/env node
// BILL-1 item 5 · WHAT EVERY ORGANIZATION IS CHARGED NEXT, STEWARD BESIDE STRIPE.
//
// The same function /admin's "Next charges" uses (server/billing/nextCharges.js), so this can't say something else.
// Prints org id, amount, date and card yes/no from each side: no names, no card details. Exits 1 on any
// disagreement, 2 when it couldn't read Stripe or the database, 0 when every row agrees.
//
// READ ONLY. The database session is set read-only, Stripe is only read (a previewed invoice is not an invoice), and
// there is no --apply.
//
//   node scripts/ops/bill1-next-charges.js                  # needs DATABASE_URL and STRIPE_BILLING_SECRET_KEY
//   node scripts/ops/bill1-next-charges.js --only=<org_id>,<org_id>
// Through Railway, from the checkout linked to it (the keys are never printed):
//   railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/bill1-next-charges.js'
"use strict";
const { Pool } = require("pg");
const F = require("../../shared/numbers/orderFigures");
const { billingStripeKey, billingStripeMode } = require("../../server/billing/stripeKeys");
const NC = require("../../server/billing/nextCharges");

const side = s => (!s ? "not read" : `${(s.amountCents == null ? "nothing" : F.usd(s.amountCents)).padEnd(11)} ${(s.on || "no date").padEnd(11)} card ${s.card.onFile ? "yes" : "no"}`).padEnd(34);
// A card's last four never reach the terminal.
const noCard = p => (/^Card:/.test(p) && /\d{4}/.test(p) ? "Card: Steward and Stripe hold two different cards." : p);

async function main() {
  const url = process.env.DATABASE_URL, key = billingStripeKey();
  if (!url || !key) { console.error("Set DATABASE_URL and STRIPE_BILLING_SECRET_KEY."); process.exit(2); }
  const Stripe = require("stripe");
  const base = process.env.TEST_MODE === "1" && process.env.STRIPE_BILLING_API_BASE ? new URL(process.env.STRIPE_BILLING_API_BASE) : null;   // tests only
  const stripe = new Stripe(key, base ? { host: base.hostname, port: base.port, protocol: "http" } : {});
  const local = /localhost|127\.0\.0\.1/.test(url);
  const pool = new Pool({ connectionString: url, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false }, max: 4 });
  pool.on("connect", c => { c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY"); });
  const query = (sql, args = []) => { let i = 0; return pool.query(sql.replace(/\?/g, () => "$" + ++i), args).then(r => r.rows); };
  try {
    const out = await NC.nextCharges({ query, stripe });
    const only = (process.argv.find(a => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean);
    const rows = only.length ? out.rows.filter(r => only.includes(r.orgId)) : out.rows;
    const live = rows.filter(r => r.steward || r.subscriptionId), waiting = rows.filter(r => !live.includes(r));
    console.log(`Stripe ${billingStripeMode(key)} mode. Read only: nothing was changed.\n`);
    console.log(`${"ORG".padEnd(30)} ${"STEWARD".padEnd(34)} ${"STRIPE".padEnd(34)} AGREES`);
    for (const r of live) {
      console.log(`${String(r.orgId || r.subscriptionId).padEnd(30)} ${side(r.steward)} ${side(r.stripe)} ${r.problems.length ? "NO" : "yes"}`);
      for (const p of r.problems) console.log("    " + noCard(p));
    }
    if (!live.length) console.log("No organization has a subscription.");
    if (waiting.length) {
      console.log("\nAgreed, and nothing is charged until it is signed and a card is saved:");
      for (const r of waiting) console.log(`${String(r.orgId || r.source.id).padEnd(30)} ${(r.amountCents == null ? "no amount" : F.usd(r.amountCents)).padEnd(11)} ${r.on || "no date"}  ${r.state}${r.linkExpired ? " (the link no longer works)" : ""}`);
    }
    const bad = live.filter(r => r.problems.length).length;
    if (!only.length) console.log("\n" + out.total.sentence);
    console.log(out.stripeError || (bad ? `${bad} of ${live.length} disagree.` : `${live.length} of ${live.length} agree.`));
    process.exitCode = out.stripeError ? 2 : bad ? 1 : 0;
  } finally { await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(2); });
