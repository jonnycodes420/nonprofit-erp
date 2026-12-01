// server/onboard/walkOrder.js · ORDER-3 item 6. THE STAGING WALK'S ORDER LEG, ITS SERVER HALF.
//
// Every merge, the staging walk (scripts/ci/staging-walk.js, step 9) takes an order the whole way,
// in Stripe test mode, on its own org: a yearly quote, Send to sign, she signs (a made-up person,
// real clicks), test card 4242, then the walk checks the test subscription is interval year at
// the quote's exact cents, the trial ends on the start day, $0 is charged today, and Billing says
// the same. This is the check that would have caught 30 Nov before a link went out.
//
//   POST /staging/walk-order/start          the quote and Send to sign (sendToSign.js, the same call
//                                           Jonathan's button makes, readiness refusal included), after
//                                           snapshotting the org's billing columns
//   GET  /staging/walk-order/:id            the facts: the order, the test subscription (interval,
//                                           cents, trial end, paid today) and Billing's price. Reads only.
//   POST /staging/walk-order/:id/cleanup    cancel the test subscription, delete the test customer,
//                                           put the org's billing columns back to the snapshot, retire the
//                                           order and the walk's sales rows
//
// Only on staging (STEWARD_ENV=staging), only with a Stripe TEST key, and only for an admin signed
// in with a walk account (@walk.staging.invalid, scripts/ops/staging-seed.js), on that account's
// own org. Anywhere else every route answers 404. No org is named in code: the org is the walker's.
"use strict";
const express = require("express");
const { newId } = require("../shared/newId");
const { isStaging } = require("../shared/stagingEnv");

const routers = { r1: express.Router() };
const WHO = { id: "system:onboard/walk-order", name: "Staging walk (order leg)" };
const WALK_DOMAIN = /@walk\.staging\.invalid$/i;
// The org's billing columns the order leg can change (startComplete.js, checkoutParams), put back after each run.
const BILLING_COLUMNS = ["plan", "subscription_status", "trial_ends_at", "stripe_subscription_id", "stripe_customer_id_test", "signed_at",
  "grace_until", "totals_due_at", "current_period_end", "billing_card_saved_at", "billing_card_brand", "billing_card_last4",
  "paper_done_at", "setup_fee_cents", "setup_fee_paid_at", "billing_mrr_cents"];
const SIGNER = { first: "Wren", last: "Walker", title: "Board Treasurer" };
const LEAD_DAYS = 10;   // the start day: far enough for Stripe's trial_end and the order link's three days

const civilIn = (at, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz || "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));

function mount(ctx) {
  const { query, run, wrap, requireAuth, requireAdmin, billingStripe, orgTzName } = ctx;
  const app = routers.r1;
  const mode = () => require("../billing/stripeKeys").billingStripeMode();
  // Not staging, not a walk account, or not a test key: there is no such route.
  const door = (req, res, next) => (isStaging() && WALK_DOMAIN.test(String((req.user && req.user.email) || "")) && billingStripe && mode() === "test")
    ? next() : res.status(404).json({ error: "not_found" });

  async function columns() {
    const have = new Set((await query(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orgs'`, [])).map(r => r.column_name));
    return BILLING_COLUMNS.filter(c => have.has(c));
  }
  async function snapshotOf(orgId) {
    const cols = await columns();
    const [o] = await query(`SELECT ${cols.join(", ")} FROM orgs WHERE id = ?`, [orgId]);
    return o || {};
  }

  // Undo one run: Stripe first (the test subscription and the customer this run made), then the org.
  async function cleanup(row) {
    const out = { subscriptionCanceled: null, customerDeleted: null, restored: false, orderRetired: false };
    const [now] = await query(`SELECT stripe_subscription_id, stripe_customer_id_test FROM orgs WHERE id = ?`, [row.org_id]);
    const snap = row.snapshot || {};
    const sub = row.subscription_id || (now && now.stripe_subscription_id !== snap.stripe_subscription_id ? now.stripe_subscription_id : null);
    const cus = row.customer_id || (now && now.stripe_customer_id_test !== snap.stripe_customer_id_test ? now.stripe_customer_id_test : null);
    if (sub) { try { await billingStripe.subscriptions.cancel(sub); out.subscriptionCanceled = sub; } catch (e) { out.subscriptionCanceled = e.code === "resource_missing" ? sub : `failed: ${e.message}`; } }
    if (cus) { try { await billingStripe.customers.del(cus); out.customerDeleted = cus; } catch (e) { out.customerDeleted = e.code === "resource_missing" ? cus : `failed: ${e.message}`; } }
    const cols = Object.keys(snap).filter(c => BILLING_COLUMNS.includes(c));
    if (cols.length) {
      await run(`UPDATE orgs SET ${cols.map(c => `${c} = ?`).join(", ")} WHERE id = ?`, [...cols.map(c => snap[c] == null ? null : snap[c]), row.org_id]);
      out.restored = true;
    }
    if (row.start_link_id) { await run(`UPDATE start_links SET status = 'revoked' WHERE id = ?`, [row.start_link_id]); out.orderRetired = true; }
    if (row.deal_id) {
      await run(`UPDATE sales_deals SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL`, [row.deal_id]).catch(() => {});
      await run(`UPDATE sales_orgs SET deleted_at = NOW() WHERE id IN (SELECT b_id FROM sales_links WHERE a_type = 'deal' AND a_id = ? AND b_type = 'org') AND deleted_at IS NULL`, [row.deal_id]).catch(() => {});
      await run(`UPDATE sales_contacts SET deleted_at = NOW() WHERE id IN (SELECT b_id FROM sales_links WHERE a_type = 'deal' AND a_id = ? AND b_type = 'contact') AND deleted_at IS NULL`, [row.deal_id]).catch(() => {});
    }
    await run(`UPDATE staging_walk_orders SET cleaned_at = NOW(), cleanup = ?::jsonb, subscription_id = COALESCE(subscription_id, ?), customer_id = COALESCE(customer_id, ?) WHERE id = ?`,
      [JSON.stringify(out), sub, cus, row.id]);
    return out;
  }

  app.post("/staging/walk-order/start", requireAuth, requireAdmin, door, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    // A run that never cleaned up (a red walk, a cancelled job) is undone first, so each run starts from the snapshot.
    for (const left of await query(`SELECT * FROM staging_walk_orders WHERE org_id = ? AND cleaned_at IS NULL ORDER BY created_at`, [orgId])) await cleanup(left);
    const snapshot = await snapshotOf(orgId);
    const [stage] = await query(`SELECT s.id, s.pipeline_id FROM sales_stages s JOIN sales_pipelines p ON p.id = s.pipeline_id
                                  WHERE COALESCE(s.kind, 'open') = 'open' ORDER BY p.position, s.position LIMIT 1`, []);
    if (!stage) return res.status(409).json({ error: "no_pipeline", message: "Staging has no sales pipeline to make the walk's deal in. Open /ops → Sales once to make the default one." });
    const id = newId("swo"), tag = id.slice(-6);
    const [org] = await query(`SELECT name FROM orgs WHERE id = ?`, [orgId]);
    const ids = { sor: newId("sor"), sco: newId("sco"), sde: newId("sde") };
    await run(`INSERT INTO sales_orgs (id, name, steward_org_id, created_by, created_by_name) VALUES (?, ?, ?, ?, ?)`, [ids.sor, `${org.name} (walk ${tag})`, orgId, WHO.id, WHO.name]);
    await run(`INSERT INTO sales_contacts (id, first_name, last_name, title, emails, created_by, created_by_name) VALUES (?, ?, ?, ?, ?::jsonb, ?, ?)`,
      [ids.sco, SIGNER.first, SIGNER.last, SIGNER.title, JSON.stringify([`signer.${tag}@walk.staging.invalid`]), WHO.id, WHO.name]);
    await run(`INSERT INTO sales_deals (id, name, pipeline_id, stage_id, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?)`,
      [ids.sde, `Staging walk order ${tag}`, stage.pipeline_id, stage.id, WHO.id, WHO.name]);
    await run(`INSERT INTO sales_links (id, a_type, a_id, b_type, b_id, is_primary, created_by, created_by_name) VALUES (?, 'deal', ?, 'org', ?, true, ?, ?), (?, 'deal', ?, 'contact', ?, true, ?, ?)`,
      [newId("sli"), ids.sde, ids.sor, WHO.id, WHO.name, newId("sli"), ids.sde, ids.sco, WHO.id, WHO.name]);
    const tz = await orgTzName(orgId);
    const startOn = civilIn(Date.now() + LEAD_DAYS * 86400000, tz);
    const Q = require("../admin/sales/quotes");
    const plans = (await Q.plansOf(query)).plans || [];
    const plan = plans.find(p => p.tier === "r2500") || plans[0];
    if (!plan) return res.status(409).json({ error: "no_plan", message: "Sales settings have no plan to quote." });
    const saved = await Q.save(ctx, ids.sde, { plan: plan.key, billing: "yearly", start_on: startOn, term: "month_to_month" }, WHO);
    if (!saved.ok) return res.status(400).json({ ...saved, step: "quote" });
    // The walk's own customer: her card goes on a test customer this run makes and the cleanup deletes.
    await run(`UPDATE orgs SET stripe_customer_id_test = NULL WHERE id = ?`, [orgId]);
    const sent = await require("../admin/sales/sendToSign").sendToSign(ctx, ids.sde, WHO);
    await run(`INSERT INTO staging_walk_orders (id, org_id, start_link_id, deal_id, order_number, snapshot, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?)`,
      [id, orgId, sent.ok ? sent.id : null, ids.sde, sent.ok ? sent.orderNumber : null, JSON.stringify(snapshot), req.user.userId, WHO.name]);
    if (!sent.ok) return res.status(409).json({ ...sent, id, step: "send_to_sign" });   // the readiness sentence, when billing isn't ready
    const [q] = await query(`SELECT price_cents, plan_name FROM sales_quotes WHERE id = ?`, [saved.id]);
    if (req.audit) req.audit.summary = `Staging walk: order ${sent.orderNumber} made by Send to sign (yearly, ${q.price_cents} cents, starts ${startOn})`;
    res.status(201).json({ ok: true, id, orderNumber: sent.orderNumber, path: sent.path, quoteCents: q.price_cents, planName: q.plan_name, startOn, tz,
      signer: { name: `${SIGNER.first} ${SIGNER.last}`, title: SIGNER.title } });
  }));

  app.get("/staging/walk-order/:id", requireAuth, requireAdmin, door, wrap(async (req, res) => {
    const [row] = await query(`SELECT * FROM staging_walk_orders WHERE id = ? AND org_id = ?`, [req.params.id, req.user.orgId]);
    if (!row) return res.status(404).json({ error: "not_found" });
    const [link] = await query(`SELECT status, signed_at, completed_at, card_step_error FROM start_links WHERE id = ?`, [row.start_link_id]);
    const [org] = await query(`SELECT plan, subscription_status, stripe_subscription_id, stripe_customer_id_test, trial_ends_at FROM orgs WHERE id = ?`, [row.org_id]);
    const tz = await orgTzName(row.org_id);
    const out = { order: { number: row.order_number, status: link ? link.status : null, cardStepError: link ? link.card_step_error : null }, subscription: null };
    const subId = org && org.stripe_subscription_id !== (row.snapshot || {}).stripe_subscription_id ? org.stripe_subscription_id : null;
    if (subId) {
      const s = await billingStripe.subscriptions.retrieve(subId, { expand: ["latest_invoice"] });
      const item = (s.items && s.items.data && s.items.data[0]) || {};
      const price = item.price || item.plan || {};
      const cus = typeof s.customer === "string" ? s.customer : s.customer && s.customer.id;
      const charges = cus ? await billingStripe.charges.list({ customer: cus, limit: 20 }) : { data: [] };
      const inv = s.latest_invoice && typeof s.latest_invoice === "object" ? s.latest_invoice : null;
      out.subscription = { id: s.id, status: s.status, interval: price.recurring ? price.recurring.interval : price.interval || null,
        unitAmount: Number.isInteger(price.unit_amount) ? price.unit_amount : Number.isInteger(price.amount) ? price.amount : null, quantity: item.quantity || 1,
        trialEnd: s.trial_end ? new Date(s.trial_end * 1000).toISOString() : null, trialEndDay: s.trial_end ? civilIn(s.trial_end * 1000, tz) : null,
        // What today cost her: the first invoice's paid amount (Stripe's whole cents) and how many charges went through.
        paidToday: inv && Number.isInteger(inv.amount_paid) ? inv.amount_paid : 0, paidCharges: (charges.data || []).filter(c => c.paid && !c.refunded && c.amount > 0).length };
      if (!row.subscription_id) await run(`UPDATE staging_walk_orders SET subscription_id = ?, customer_id = ? WHERE id = ?`, [s.id, cus, row.id]);
    }
    res.json(out);
  }));

  app.post("/staging/walk-order/:id/cleanup", requireAuth, requireAdmin, door, wrap(async (req, res) => {
    const [row] = await query(`SELECT * FROM staging_walk_orders WHERE id = ? AND org_id = ?`, [req.params.id, req.user.orgId]);
    if (!row) return res.status(404).json({ error: "not_found" });
    if (row.cleaned_at) return res.json({ ok: true, already: true, cleanup: row.cleanup });
    const out = await cleanup(row);
    const [after] = await query(`SELECT ${(await columns()).join(", ")} FROM orgs WHERE id = ?`, [row.org_id]);
    const same = Object.keys(row.snapshot || {}).every(c => String(after[c] == null ? "" : new Date(after[c]).getTime() || after[c]) === String(row.snapshot[c] == null ? "" : new Date(row.snapshot[c]).getTime() || row.snapshot[c]));
    if (req.audit) req.audit.summary = `Staging walk: order ${row.order_number || "(none)"} cleaned up`;
    res.json({ ok: out.restored && same && !/^failed/.test(String(out.subscriptionCanceled)) && !/^failed/.test(String(out.customerDeleted)), restoredToSnapshot: same, cleanup: out });
  }));
}

module.exports = { routers, mount, BILLING_COLUMNS, WALK_DOMAIN };
