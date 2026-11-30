#!/usr/bin/env node
// PRICING-2 · EVERY ORG'S PLAN TODAY, AND THE BAND IT LANDS IN UNDER THE NEW PRICES. READ-ONLY.
//
// Lists each org by id (never by name): its plan, its status, what Stripe
// bills it today (billing_mrr_cents), any price set before PRICING-2
// (custom_price_cents), its record count (shared/numbers/records.js, the one
// count Billing shows), and the band and price that count gives under
// shared/pricing.js. It writes NOTHING and has no --apply. No org's billing
// changes until Jonathan sets its terms on /ops.
//
// Usage (staging, from the main checkout that is linked to Railway):
//   railway run --environment staging --service web -- sh -c \
//     'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/pricing2-census-readonly.js'
"use strict";
const { Pool } = require("pg");
const R = require("../../shared/numbers/records");
const P = require("../../shared/pricing.js");

const usd = n => (n == null ? "-" : "$" + Number(n).toLocaleString("en-US"));

(async () => {
  const url = process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is required."); process.exit(2); }
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await pool.query("SET default_transaction_read_only = on");
    let i = 0;
    const q = (sql, args) => pool.query(sql.replace(/\?/g, () => "$" + (++i)), args).then(r => { i = 0; return r.rows; });
    const orgs = await q(`SELECT id, plan, subscription_status, COALESCE(org_kind, '') AS kind, billing_mrr_cents, custom_price_cents
                            FROM orgs ORDER BY created_at`, []);
    const counts = await R.countRecordsFor(q, orgs.map(o => o.id));
    console.log(`${orgs.length} orgs. ${R.SENTENCE}\n`);
    console.log(["org", "kind", "plan", "status", "Stripe bills /mo", "price set before", "records", "new band", "new monthly", "new annual", "setup"].join("\t"));
    const tally = {};
    for (const o of orgs) {
      const n = counts[o.id] || 0;
      const band = P.bandForRecords(n);
      const price = P.bandPrice(band);
      tally[band.id] = (tally[band.id] || 0) + 1;
      console.log([o.id, o.kind || "-", o.plan || "-", o.subscription_status || "-",
        o.billing_mrr_cents == null ? "-" : usd(o.billing_mrr_cents / 100),
        o.custom_price_cents == null ? "-" : usd(o.custom_price_cents / 100),
        n, band.label, price ? usd(price.monthlyUsd) : "quote", price ? usd(price.annualUsd) : "quote", price ? usd(price.setupUsd) : "quote"].join("\t"));
    }
    console.log("\nBy new band: " + Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(", "));
  } finally { await pool.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
