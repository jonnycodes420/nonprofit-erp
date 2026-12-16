#!/usr/bin/env node
// BILL-1 · CLOSE LINKS AND BILLING DATES LEFT WRONG BEFORE BILL-1.
//
//   signed     a close link for an organization that already existed stayed "Waiting" after she signed. Stripe says its
//              Checkout was completed: the row is marked signed, with its subscription.
//   next date  an organization with a live subscription and no next charge date, wiped by a subscription update from
//              Stripe's newer API. The date is read from Stripe and put back.
// No price, subscription or charge is touched, in Steward or in Stripe, and nothing is sent.
//
// Dry run by default, in a READ ONLY transaction. --apply runs in one transaction through prodGuard.writerDbUrl (a
// remote database also needs --i-know-this-is-prod), by `system:bill-1`, with one audit row for each organization.
// Prints ids only. Running it twice finds nothing the second time. Jonathan runs it on prod; never at deploy.
//
//   node scripts/ops/bill1-close-links.js [--apply] [--i-know-this-is-prod]
"use strict";
const crypto = require("crypto");
const { Pool } = require("pg");
const { billingStripeKey, billingStripeMode } = require("../../server/billing/stripeKeys");
const { periodEndOf } = require("../../server/billing/stripeDates");
const { markSigned } = require("../../server/billing/closeDone");

const ACTOR = { id: "system:bill-1", name: "Steward (billing dates)" };
const orNull = p => p.catch(e => { if (e.code === "resource_missing") return null; throw e; });

async function find(rowsOf, stripe) {
  const signed = [], dates = [];
  for (const r of await rowsOf(`SELECT id, target_org_id, stripe_session_id FROM close_links WHERE status = 'open' AND target_org_id IS NOT NULL AND stripe_session_id IS NOT NULL ORDER BY created_at`)) {
    const s = await orNull(stripe.checkout.sessions.retrieve(r.stripe_session_id));
    if (s && s.status === "complete") signed.push({ id: r.id, orgId: r.target_org_id, session: { ...s, metadata: { ...(s.metadata || {}), closeLinkId: r.id } } });
  }
  for (const o of await rowsOf(`SELECT id, stripe_subscription_id FROM orgs WHERE stripe_subscription_id IS NOT NULL AND current_period_end IS NULL AND subscription_status IN ('trialing', 'active', 'past_due') ORDER BY id`)) {
    const end = periodEndOf(await orNull(stripe.subscriptions.retrieve(o.stripe_subscription_id)));
    if (end) dates.push({ orgId: o.id, end });
  }
  return { signed, dates };
}

async function main() {
  const apply = process.argv.includes("--apply");
  if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  const url = process.env.DATABASE_URL, key = billingStripeKey();
  if (!url || !key) { console.error("Set DATABASE_URL and STRIPE_BILLING_SECRET_KEY."); process.exit(2); }
  const Stripe = require("stripe");
  const stripe = new Stripe(key);
  const pool = new Pool({ connectionString: url, ssl: process.env.DB_SSL === "disable" || /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  const c = await pool.connect();
  const rowsOf = (sql, args) => c.query(sql, args).then(r => r.rows);
  const run = (sql, args = []) => { let i = 0; return c.query(sql.replace(/\?/g, () => "$" + ++i), args).then(r => ({ changes: r.rowCount })); };
  const audit = (orgId, type, id, summary) => run(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, summary, record_count, request_path) VALUES (?, ?, ?, ?, 'system', 'updated', ?, ?, ?, 1, ?)`,
    ["al_" + crypto.randomBytes(10).toString("hex"), orgId, ACTOR.id, ACTOR.name, type, id, summary, ACTOR.id]);
  try {
    await c.query(apply ? "BEGIN" : "BEGIN READ ONLY");
    const f = await find(rowsOf, stripe);
    for (const s of f.signed) console.log(`signed     ${s.id}  ${s.orgId}`);
    for (const d of f.dates) console.log(`next date  ${d.orgId}  ${d.end.slice(0, 10)}`);
    if (apply) {
      const col = billingStripeMode(key) === "test" ? "stripe_customer_id_test" : "stripe_customer_id";
      for (const s of f.signed) {
        await markSigned({ run, billingCustomerColumn: () => col }, s.session, s.orgId);
        await audit(s.orgId, "close_link", s.id, "Its close link was signed and still read Waiting; marked signed from Stripe.");
      }
      for (const d of f.dates) {
        await run(`UPDATE orgs SET current_period_end = ? WHERE id = ? AND current_period_end IS NULL`, [d.end, d.orgId]);
        await audit(d.orgId, "org", d.orgId, "Its next charge date was missing; read back from Stripe.");
      }
    }
    await c.query(apply ? "COMMIT" : "ROLLBACK");
    console.log(`${apply ? "applied" : "dry run"}: ${f.signed.length} close link(s) to mark signed, ${f.dates.length} next charge date(s) to put back.${apply ? "" : " Nothing was changed. Run with --apply to do it."}`);
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
  finally { c.release(); await pool.end(); }
}
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { find };
