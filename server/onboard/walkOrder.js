// server/onboard/walkOrder.js · ORDER-3 item 6. THE STAGING WALK'S ORDER LEG, ITS SERVER HALF.
//
// Every merge, the staging walk (scripts/ci/staging-walk.js, step 9) takes an order to Stripe, in test
// mode, on its own org: a yearly quote, Send to sign, she signs (a made-up person, real clicks), the
// card step opens Stripe's Checkout, then the walk checks what Stripe holds: interval year at the
// quote's exact cents, $0 due today, the first charge on the start day, and Billing says the same.
// This is the check that would have caught 30 Nov before a link went out. Typing card 4242 on Stripe's
// hosted page is not automated: Stripe challenges an automated browser there (hCaptcha, 1 Dec), and
// the walk does not get around that. The facts route still reads a subscription when one exists.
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
const PRICING_SHARED = require("../../shared/pricing.js");   // HONEST-8 item 2: the walk org's own band

const routers = { r1: express.Router() };
const WHO = { id: "system:onboard/walk-order", name: "Staging walk (order leg)" };
const WALK_DOMAIN = /@walk\.staging\.invalid$/i;
// The org's billing columns the order leg can change (startComplete.js, checkoutParams), put back after each run.
const BILLING_COLUMNS = ["plan", "subscription_status", "trial_ends_at", "stripe_subscription_id", "stripe_customer_id_test", "signed_at",
  "grace_until", "totals_due_at", "current_period_end", "billing_card_saved_at", "billing_card_brand", "billing_card_last4",
  "paper_done_at", "setup_fee_cents", "setup_fee_paid_at", "billing_mrr_cents",
  "billing_failed_cents", "billing_failed_at", "billing_next_attempt_at", "billing_cancel_at"];   // BILL-1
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
    const made = row.made_org_id ? await require("./walkNewOrg").cleanupMade(ctx, row) : null;   // ORDER-4: the org this run made
    const out = { subscriptionCanceled: null, customerDeleted: null, restored: false, orderRetired: false, ...(made ? { made } : {}) };
    const [now] = await query(`SELECT stripe_subscription_id, stripe_customer_id_test FROM orgs WHERE id = ?`, [row.org_id]);
    const snap = row.snapshot || {};
    // A fresh run's subscription and customer were the made org's (cleaned above); the walk org's own are untouched.
    const sub = made ? null : row.subscription_id || (now && now.stripe_subscription_id !== snap.stripe_subscription_id ? now.stripe_subscription_id : null);
    const cus = made ? null : row.customer_id || (now && now.stripe_customer_id_test !== snap.stripe_customer_id_test ? now.stripe_customer_id_test : null);
    if (sub) { try { await billingStripe.subscriptions.cancel(sub); out.subscriptionCanceled = sub; } catch (e) { out.subscriptionCanceled = e.code === "resource_missing" ? sub : `failed: ${e.message}`; } }
    // The run's Checkout Session, if she never finished it, is expired so nothing can complete it later.
    const [lk] = row.start_link_id ? await query(`SELECT stripe_session_id FROM start_links WHERE id = ?`, [row.start_link_id]) : [];
    if (!made && lk && lk.stripe_session_id) { try { const cs = await billingStripe.checkout.sessions.retrieve(lk.stripe_session_id); if (cs.status === "open") { await billingStripe.checkout.sessions.expire(cs.id); out.sessionExpired = cs.id; } } catch (e) { out.sessionExpired = `failed: ${e.message}`; } }
    if (cus) { try { await billingStripe.customers.del(cus); out.customerDeleted = cus; } catch (e) { out.customerDeleted = e.code === "resource_missing" ? cus : `failed: ${e.message}`; } }
    const cols = Object.keys(snap).filter(c => BILLING_COLUMNS.includes(c));
    if (cols.length) {
      await run(`UPDATE orgs SET ${cols.map(c => `${c} = ?`).join(", ")} WHERE id = ?`, [...cols.map(c => snap[c] == null ? null : snap[c]), row.org_id]);
      out.restored = true;
    }
    if (row.start_link_id) { await run(`UPDATE start_links SET status = 'revoked' WHERE id = ?`, [row.start_link_id]); out.orderRetired = true; }
    if (row.deal_id) {
      await require("../admin/sales/walkDeal").retire(run, row.deal_id);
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
    const id = newId("swo"), tag = id.slice(-6);
    const [org] = await query(`SELECT name FROM orgs WHERE id = ?`, [orgId]);
    const tz = await orgTzName(orgId);
    const startOn = civilIn(Date.now() + LEAD_DAYS * 86400000, tz);
    // HONEST-8 item 2: the order is written at the walk org's own band, the band Billing shows it in.
    const [rc] = await query(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id = ? AND deleted_at IS NULL`, [orgId]);
    const bandId = (PRICING_SHARED.bandForRecords(rc ? rc.n : 0) || {}).id || null;
    // ORDER-4 item 4: { fresh: true } walks the no-org path: a deal with no Steward org, "Make their Steward org", then Send to sign.
    if ((req.body || {}).fresh) {
      const r = await require("./walkNewOrg").start(ctx, { orgName: org.name, tag, startOn, signer: SIGNER, who: WHO, bandId });
      const sent = r.sent || {};
      await run(`INSERT INTO staging_walk_orders (id, org_id, start_link_id, deal_id, order_number, snapshot, made_org_id, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?)`,
        [id, orgId, sent.ok ? sent.id : null, r.deal ? r.deal.dealId : r.dealId || null, sent.ok ? sent.orderNumber : null, JSON.stringify(snapshot), r.madeOrgId || null, req.user.userId, WHO.name]);
      if (!r.ok || !sent.ok) return res.status(409).json({ ...(r.ok ? sent : r), id, step: r.ok ? "send_to_sign" : r.step });
      if (req.audit) req.audit.label(`Staging walk: org made from a deal, order ${sent.orderNumber} made by Send to sign`);
      return res.status(201).json({ ok: true, id, fresh: true, madeOrgId: r.madeOrgId, orderNumber: sent.orderNumber, path: sent.path, quoteCents: r.deal.quoteCents,
        planName: r.deal.planName, startOn, tz, signer: { name: `${SIGNER.first} ${SIGNER.last}`, title: SIGNER.title } });
    }
    const deal = await require("../admin/sales/walkDeal").make(ctx, { orgId, orgName: org.name, tag, startOn, signer: SIGNER, who: WHO, bandId });
    if (!deal.ok) { if (deal.dealId) await require("../admin/sales/walkDeal").retire(run, deal.dealId); return res.status(409).json(deal); }
    const ids = { sde: deal.dealId };
    // The walk's own customer: her card goes on a test customer this run makes and the cleanup deletes.
    await run(`UPDATE orgs SET stripe_customer_id_test = NULL WHERE id = ?`, [orgId]);
    const sent = await require("../admin/sales/sendToSign").sendToSign(ctx, ids.sde, WHO);
    await run(`INSERT INTO staging_walk_orders (id, org_id, start_link_id, deal_id, order_number, snapshot, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?)`,
      [id, orgId, sent.ok ? sent.id : null, ids.sde, sent.ok ? sent.orderNumber : null, JSON.stringify(snapshot), req.user.userId, WHO.name]);
    if (!sent.ok) return res.status(409).json({ ...sent, id, step: "send_to_sign" });   // the readiness sentence, when billing isn't ready
    const q = { price_cents: deal.quoteCents, plan_name: deal.planName };
    if (req.audit) req.audit.summary = `Staging walk: order ${sent.orderNumber} made by Send to sign (yearly, ${q.price_cents} cents, starts ${startOn})`;
    res.status(201).json({ ok: true, id, orderNumber: sent.orderNumber, path: sent.path, quoteCents: q.price_cents, planName: q.plan_name, startOn, tz,
      signer: { name: `${SIGNER.first} ${SIGNER.last}`, title: SIGNER.title } });
  }));

  app.get("/staging/walk-order/:id", requireAuth, requireAdmin, door, wrap(async (req, res) => {
    const [row] = await query(`SELECT * FROM staging_walk_orders WHERE id = ? AND org_id = ?`, [req.params.id, req.user.orgId]);
    if (!row) return res.status(404).json({ error: "not_found" });
    const [link] = await query(`SELECT status, signed_at, completed_at, card_step_error, stripe_session_id, first_charge_at FROM start_links WHERE id = ?`, [row.start_link_id]);
    const billOrg = row.made_org_id || row.org_id;   // ORDER-4: a fresh run bills the org it made
    const [org] = await query(`SELECT plan, subscription_status, stripe_subscription_id, stripe_customer_id_test, trial_ends_at FROM orgs WHERE id = ?`, [billOrg]);
    const tz = await orgTzName(billOrg);
    const out = { order: { number: row.order_number, status: link ? link.status : null, cardStepError: link ? link.card_step_error : null,
      firstChargeDay: link && link.first_charge_at ? civilIn(link.first_charge_at, tz) : null }, session: null, subscription: null };
    // The card step's Checkout Session, as Stripe holds it: what she will be billed, and what is due today. Stripe's hosted
    // page challenges an automated browser (hCaptcha), so the walk reads the session itself rather than typing a card there.
    if (link && link.stripe_session_id) {
      const cs = await billingStripe.checkout.sessions.retrieve(link.stripe_session_id, { expand: ["line_items"] });
      const li = (cs.line_items && cs.line_items.data && cs.line_items.data[0]) || {};
      const pr = li.price || {};
      out.session = { mode: cs.mode, status: cs.status, interval: pr.recurring ? pr.recurring.interval : null,
        unitAmount: Number.isInteger(pr.unit_amount) ? pr.unit_amount : null, quantity: li.quantity || 1,
        dueToday: Number.isInteger(cs.amount_total) ? cs.amount_total : null, currency: cs.currency };
    }
    const subId = org && (row.made_org_id || org.stripe_subscription_id !== (row.snapshot || {}).stripe_subscription_id) ? org.stripe_subscription_id : null;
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
    }
    if (row.made_org_id) out.made = await require("./walkNewOrg").facts(ctx, row);   // ORDER-4: her account, and the key to try
    res.json(out);
  }));

  // ORDER-4 item 4: test card 4242 goes in on a fresh run's Checkout Session (walkNewOrg.card says why not Stripe's page).
  app.post("/staging/walk-order/:id/card", requireAuth, requireAdmin, door, wrap(async (req, res) => {
    const [row] = await query(`SELECT * FROM staging_walk_orders WHERE id = ? AND org_id = ? AND made_org_id IS NOT NULL AND cleaned_at IS NULL`, [req.params.id, req.user.orgId]);
    if (!row) return res.status(404).json({ error: "not_found" });
    // FIX-99: the walk is signed in to its own organization, and this finishes the signup of the one it made.
    const r = await require("../db/orgScope").forOrg(row.made_org_id, () => require("./walkNewOrg").card(ctx, row));
    if (r.ok) await run(`UPDATE staging_walk_orders SET subscription_id = COALESCE(subscription_id, ?), customer_id = COALESCE(customer_id, ?) WHERE id = ?`, [r.subscriptionId || null, r.customerId || null, row.id]);
    res.status(r.ok ? 200 : 409).json(r);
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
