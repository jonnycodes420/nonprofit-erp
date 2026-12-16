// routes/billing.js — super-admin routes, and where sign-in and billing are mounted.
//
// FIX-1 split: moved here VERBATIM from server.js. SPLIT-7 is moving it on into
// server/billing/, one module per family: sign-in, plans, orders and Lost & Found
// are there now. This file only shrinks (scripts/ci/arch-check.js "split-shells").
//
// How it is wired, so it behaves exactly as the one file did:
//   * server.js still mounts routers.r0 and routers.r1 at the same two places. Each
//     module's router sits inside them in the order below, the order its first route
//     held in the one file. Two routes that can answer the same request keep the
//     order they had (scripts/ci/route-diff.js checks it against main).
//   * server.js still calls mount() once, at the end of boot. mountAll() mounts
//     each module after the ones it reads: what a module's mount() hands back,
//     the next one finds on ctx.
// Tests read the old file through readSource("server.js") and
// splitText("routes/billing.js") (scripts/lib/readSource.js).
const express = require("express");
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
// FIX-4 5 — the price→plan lookup, so the reconcile below names the plan the
// live subscription is actually on rather than trusting a stale column.
const { planFromSubscription } = require("../server/billing/billingPlans");
const ORG_KIND = require("../server/orgs/orgKind");
const orgTime = require("../shared/numbers/orgTime");   // CLOCK-1: Steward's own months

const routers = {
  r0: express.Router(),
  r1: express.Router(),
  s0: express.Router(),
  s1: express.Router(),
};

// The order Express tries them in: the order the routes held in the one file.
routers.r0.use(require("../server/billing/plans").routers.r0);
routers.r0.use(routers.s0);   // the routes still below
routers.r1.use(require("../server/onboard/routes").routers.r1);   // ONBOARD-1: start links, staged imports
routers.r1.use(require("../server/billing/signIn").routers.r1);
routers.r1.use(routers.s1);   // the routes still below
routers.r1.use(require("../server/billing/plans").routers.r1);
routers.r1.use(require("../server/billing/orders").routers.r1);
routers.r1.use(require("../server/billing/lostAndFound").routers.r1);

function mount(ctx) {
const {
  billingCustomerColumn, billingStripe, checkBillingPriceModes, checkWebhookSubscriptions,
  displayNameCase, einLookup, handleBillingConfigError, linkEmailToAccounts, opsAlert,
  orgMailGateCache, orgSendingIdentity, PRICING, processNetworkGate, query, reconcileStripeVsGifts,
  recordTick, requireAdmin, requireAuth, requireSuperAdmin, resend, retryFailedNotifications, run,
  sampleDataMod, stripeChargesEnabled, wrap,
} = ctx;
let app = routers.s0;

// ── Notification retry (ops/test hook — BUILD-45 / F-2) ────────────────────
// Drives retryFailedNotifications NOW for the caller (drives the exact
// scheduled path; same bar as /pipeline/run-auto-lapse, /workflows/run-sweeps).
// `force` retries due-or-not (for a deterministic test); otherwise honors the
// backoff window. SECURE-1: super admin only. The retry runs over EVERY org's
// failed notifications, so an org admin of a self-signup org could force a
// burst of mail across tenants past the backoff.
app.post("/admin/notifications/retry", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const result = await retryFailedNotifications({ force: !!(req.body && req.body.force) });
  res.json(result);
}));

// ── Sentry test hook (org-admin-gated) ─────────────────────────────────────
// Fires a deliberate test error down one of the two backend reporting paths:
//   ?mode=route      → throws inside a route handler (Express error handler → Sentry)
//   ?mode=rejection  → fire-and-forget rejected promise (process unhandledRejection → Sentry)
// Used to verify events actually arrive in Sentry — safe to keep: admin-only,
// writes nothing, and each call produces exactly one error event.
app.post("/admin/debug/sentry-test", requireAuth, requireAdmin, wrap(async (req, res) => {
  const mode = req.query.mode || "route";
  if (mode === "rejection") {
    setTimeout(() => { Promise.reject(new Error(`[sentry-test] deliberate unhandledRejection by ${req.user.userId} at ${new Date().toISOString()}`)); }, 10);
    return res.json({ ok: true, fired: "rejection" });
  }
  // SECURE-2: an optional note rides in the message, so a test can plant a
  // donor's details here and prove the redactor took them out of the log
  // line and the Sentry event.
  const note = typeof (req.body && req.body.note) === "string" ? " " + req.body.note.slice(0, 300) : "";
  throw new Error(`[sentry-test] deliberate route error by ${req.user.userId} at ${new Date().toISOString()}${note}`);
}));
function clearOrgMailGate(orgId) {
  if (orgId) orgMailGateCache.delete(orgId); else orgMailGateCache.clear();
}

// Addresses that cannot reach a real person — RFC 2606's reserved names, which
// publish no MX. Everything else is a real mailbox somewhere, which is the
// whole point of the check.
//
// It lives in shared/reservedDomains.js rather than here because
// tests/email-links.test.js bans the LOOPBACK HOSTNAME from server.js
// OUTRIGHT -- no exception list, because the moment a guard grows one it stops
// being checkable. The predicate legitimately has to name that hostname, so it
// went somewhere it can. (And this comment deliberately does not write it
// either: a guard that greps source must strip comments first, or the file
// explaining why a string was removed fails the rule it documents -- a trap
// this repo has already paid for twice.)
let _reservedDomains = null;
async function reservedDomains() {
  return _reservedDomains || (_reservedDomains = await import("../shared/reservedDomains.js"));
}

// The alert the incident would have tripped on 10 September: a demo org sent
// mail to a real mailbox provider. Run on a tick rather than in the send path,
// so a slow check can never delay or break a send.
async function checkDemoOrgSends() {
  const rows = await query(
    `SELECT e.org_id, o.name AS org_name, e.recipient_domain, COUNT(*)::int AS n
       FROM email_log e JOIN orgs o ON o.id = e.org_id
      WHERE e.created_at >= NOW() - INTERVAL '1 hour'
        AND e.status = 'sent'
        AND (${ORG_KIND.demoOrgSql("o")} OR o.emails_enabled = FALSE)
      GROUP BY e.org_id, o.name, e.recipient_domain`);
  const { reachesARealMailbox } = await reservedDomains();
  const bad = rows.filter(r => r.recipient_domain && reachesARealMailbox(r.recipient_domain));
  if (!bad.length) return "clean";
  await opsAlert("demo_org_send",
    `A demo organization sent mail to a real address`,
    bad.map(b => `${b.org_name} (${b.org_id}) sent ${b.n} to ${b.recipient_domain}`).join("; "));
  return `ALERTED: ${bad.length}`;
}
app = routers.s1;

// THE PAGE. One route, super-admin only, four sections, all reads.
app.get("/admin/observability", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const [emails, ticks, sources, agent, demoSends] = await Promise.all([
    // Every outbound email in the last 7 days: org, recipient DOMAIN, template
    // and status. Never the address.
    query(`SELECT e.id, e.org_id, o.name AS org_name, o.org_kind, o.emails_enabled,
                  e.recipient_domain, e.kind, e.subject, e.status, e.error, e.created_at
             FROM email_log e LEFT JOIN orgs o ON o.id = e.org_id
            WHERE e.created_at >= NOW() - INTERVAL '7 days'
            ORDER BY e.created_at DESC LIMIT 500`),
    // Every background tick with its last run and result.
    query(`SELECT DISTINCT ON (name) name, started_at, finished_at, ok, detail, error
             FROM tick_log ORDER BY name, started_at DESC`),
    // Every giving-source sync with rows read and errors.
    query(`SELECT gs.id, gs.org_id, o.name AS org_name, gs.provider, gs.status,
                  gs.last_synced_at, gs.last_error
             FROM giving_sources gs LEFT JOIN orgs o ON o.id = gs.org_id
            ORDER BY gs.last_synced_at DESC NULLS LAST LIMIT 200`).catch(() => []),
    // Every agent run with proposals made and withheld.
    query(`SELECT r.id, r.org_id, o.name AS org_name, r.started_at, r.status,
                  r.drafted, r.sent, r.declined, r.withheld, r.withheld_reason, r.error
             FROM agent_runs r LEFT JOIN orgs o ON o.id = r.org_id
            WHERE r.started_at >= NOW() - INTERVAL '7 days'
            ORDER BY r.started_at DESC LIMIT 200`).catch(() => []),
    query(`SELECT COUNT(*)::int AS n FROM email_log e JOIN orgs o ON o.id = e.org_id
            WHERE e.created_at >= NOW() - INTERVAL '7 days' AND e.status='sent'
              AND (${ORG_KIND.demoOrgSql("o")} OR o.emails_enabled = FALSE)`),
  ]);

  // THE ONE LINE THAT WOULD HAVE ENDED THE INCIDENT ON DAY ONE.
  const { reachesARealMailbox } = await reservedDomains();
  const realProviderFromDemo = emails.filter(e =>
    e.status === "sent" && e.recipient_domain && reachesARealMailbox(e.recipient_domain)
    && (ORG_KIND.isDemoOrg(e) || e.emails_enabled === false));

  res.json({
    window: "7 days",
    emails,
    // Counted separately so it is a HEADLINE, not a row somebody has to spot.
    alarm: {
      demoOrgRealSends: realProviderFromDemo.length,
      demoOrgSendsAny: (demoSends && demoSends[0] && demoSends[0].n) || 0,
      failedTicks: ticks.filter(t => t.ok === false).map(t => t.name),
      sourceErrors: (sources || []).filter(x => x.last_error).map(x => x.id),
      sentence: realProviderFromDemo.length
        ? `${realProviderFromDemo.length} message${realProviderFromDemo.length === 1 ? "" : "s"} ` +
          `reached a real mailbox provider from an organization marked as demonstration data.`
        : "",
    },
    ticks, sources, agentRuns: agent,
    // What the alert would do, and to whom, stated rather than assumed.
    alerting: { to: process.env.FOUNDER_EMAIL || null,
                configured: !!process.env.FOUNDER_EMAIL,
                triggers: ["a demo org sending to a real address", "a background tick failing", "a 5xx burst"] },
  });
}));

// Drives the demo-org check now, for ops and for the suite.
app.post("/admin/observability/run-checks", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const demo = await recordTick("demo-org-send-check", checkDemoOrgSends);
  res.json({ ok: true, demo });
}));

// MAIL-1: the founder onboarding drip that lived here is gone. Jonathan writes
// and sends onboarding himself; see mailPolicy.js.
// Ops/test hook (super-admin — the guard reads across every org's connected
// account, so it is a platform operation, not an org-scoped one). Returns the
// full divergence detail so a human can act: charge id, account, amount, age.
app.post("/admin/reconcile/run", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const result = await reconcileStripeVsGifts();
  res.json(result);
}));
// BUILD-63 Part 2 — on-demand manifest-vs-live-subscription diff (super-admin).
// Returns the full per-endpoint diff (missing/extra event types) so Jonathan can
// fix the subscription list in one pass. Read-only.
app.post("/admin/webhook-subscriptions/check", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const result = await checkWebhookSubscriptions();
  res.json(result);
}));

app.get("/admin/billing-diagnostic", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const status = await checkBillingPriceModes();
  res.json({
    billingConfigured: !!billingStripe,
    ...status,
    hint: status.ok === false
      ? "The billing key and price IDs are in different Stripe modes. Align them (all test or all live)."
      : undefined,
  });
}));

// ── FIX-4 5 · PUT THE SUBSCRIPTION BACK ON THE ORG ────────────────────────
// A signup through Start now takes a card, and Stripe creates a TRIALING
// subscription the moment Checkout completes. The org learns about it from
// one webhook (`checkout.session.completed` → provisionOrgFromCloseLink). If
// that event is not delivered — the endpoint was down, the event type was
// not subscribed, the delivery was dropped — the money side of Stripe is
// perfectly correct and Steward's copy of it is blank, and everything that
// reads `orgs.stripe_subscription_id` then refuses: the Customer Portal, the
// cancel button, the seven-day reminder, and the $1 test, which is the one
// that says so out loud.
//
// Stripe is the record. This reads it back and writes what is true:
//   1. the close link that created this org already stored the subscription
//      id — the cheapest and most certain answer;
//   2. failing that, the org's Stripe CUSTOMER, whose live subscriptions
//      Stripe will list.
//
// It never CREATES a subscription and never charges anything. If Stripe has
// none, it says so and changes nothing, because an org with no subscription
// is a real state and inventing one would be worse than reporting it.
app.post("/admin/orgs/:id/reconcile-subscription", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  if (!billingStripe) return res.status(503).json({ error: "stripe_not_configured", message: "Platform billing is not configured, so there is nothing to read back from Stripe." });
  const [org] = await query(
    `SELECT id, name, plan, subscription_status, stripe_subscription_id, close_link_id,
            stripe_customer_id, stripe_customer_id_test FROM orgs WHERE id=?`, [req.params.id]);
  if (!org) return res.status(404).json({ error: "org_not_found", message: "That organization does not exist." });
  if (org.stripe_subscription_id) {
    return res.json({ ok: true, changed: false, subscriptionId: org.stripe_subscription_id,
      message: `${org.name} already has a Stripe subscription on file. Nothing was changed.` });
  }

  // 1 — the close link that created this org.
  let subId = null, found = "";
  if (org.close_link_id) {
    const [cl] = await query("SELECT stripe_subscription_id FROM close_links WHERE id=?", [org.close_link_id]);
    if (cl && cl.stripe_subscription_id) { subId = cl.stripe_subscription_id; found = "the close link it signed up through"; }
  }
  if (!subId) {
    const [cl] = await query("SELECT stripe_subscription_id FROM close_links WHERE org_id=? AND stripe_subscription_id IS NOT NULL ORDER BY completed_at DESC LIMIT 1", [org.id]);
    if (cl && cl.stripe_subscription_id) { subId = cl.stripe_subscription_id; found = "the close link it signed up through"; }
  }

  // 2 — Stripe itself, through the customer.
  const customerId = org.stripe_customer_id || org.stripe_customer_id_test || null;
  if (!subId && customerId) {
    try {
      const list = await billingStripe.subscriptions.list({ customer: customerId, status: "all", limit: 10 });
      // The live one, and only a live one: a cancelled subscription is not a
      // subscription to put back, it is history.
      const live = (list?.data || []).find(s => ["trialing", "active", "past_due", "unpaid"].includes(s.status));
      if (live) { subId = live.id; found = "Stripe, on this organization's customer"; }
    } catch (err) {
      if (handleBillingConfigError(err, res, { plan: org.plan, surface: "subscription reconcile" })) return;
      throw err;
    }
  }

  if (!subId) {
    return res.status(409).json({
      error: "no_subscription_in_stripe",
      message: `Stripe has no live subscription for ${org.name}${customerId ? "" : ", and no Stripe customer is on file for it either"}. `
        + `Nothing was changed. Close them onto a plan, or have them sign up through Start now.`,
    });
  }

  const sub = await billingStripe.subscriptions.retrieve(subId);
  const priceId = sub?.items?.data?.[0]?.price?.id || null;
  const plan = planFromSubscription(sub) || org.plan || null;
  const status = sub.status === "trialing" ? "trialing"
    : ["active"].includes(sub.status) ? "active"
    : ["past_due", "unpaid"].includes(sub.status) ? "past_due"
    : sub.status === "canceled" ? "cancelled" : org.subscription_status;
  const trialEnd = sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null;
  const periodEnd = sub.current_period_end ? new Date(sub.current_period_end * 1000).toISOString() : null;
  const cust = typeof sub.customer === "string" ? sub.customer : sub.customer?.id || customerId;

  await run(
    `UPDATE orgs SET stripe_subscription_id=?, subscription_status=?, plan=COALESCE(?, plan),
            trial_ends_at=COALESCE(?, trial_ends_at), current_period_end=COALESCE(?, current_period_end),
            ${billingCustomerColumn()}=COALESCE(?, ${billingCustomerColumn()})
      WHERE id=?`,
    [subId, status, plan, trialEnd, periodEnd, cust, org.id]);
  // The card, so the seven-day reminder can name it. Best effort: a missing
  // card is a worse reminder, never a failed reconcile.
  try {
    const full = await billingStripe.subscriptions.retrieve(subId, { expand: ["default_payment_method"] });
    const pm = full && full.default_payment_method;
    if (pm && pm.card) await run("UPDATE orgs SET billing_card_brand=?, billing_card_last4=? WHERE id=?", [pm.card.brand, pm.card.last4, org.id]);
  } catch { /* the reminder degrades; the reconcile does not */ }
  console.log(`[reconcile-subscription] ${org.id} (${org.name}) <- ${subId} (${sub.status}, price ${priceId}) via ${found}, by ${req.user.email}`);

  res.json({ ok: true, changed: true, subscriptionId: subId, status, plan,
    trialEndsAt: trialEnd, foundVia: found,
    message: `${org.name} is on ${PRICING.planDisplayName(plan) || plan || "a plan"}, ${status}. `
      + `Steward read the subscription back from ${found} and saved it. Nothing was charged.` });
}));

// ── GTM-1a 4 · THE $1 PRICE, AND THE ONE DOOR TO IT ───────────────────────
// It is never public: it is not in `TIERS`, so nothing that renders the
// pricing page or reads a signup body can name it, and `validateCloseLink`
// refuses it by name so a close link cannot sell it either. This is the only
// way onto it, it is super-admin only, and it moves an org that ALREADY
// EXISTS — it never creates one.
//
// It is for one thing: proving a live charge end to end with real money that
// is one dollar. The guard is tests/gtm1a-internal-price.test.js.
app.post("/admin/orgs/:id/internal-test-price", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const priceId = process.env[PRICING.INTERNAL_TEST.env];
  if (!priceId) {
    return res.status(400).json({
      error: "internal_price_not_configured",
      message: `${PRICING.INTERNAL_TEST.env} is not set. Create the $1 price in Stripe and set it before moving anyone onto it.`,
    });
  }
  if (!billingStripe) return res.status(503).json({ error: "stripe_not_configured" });

  const rows = await query(
    `SELECT id, name, plan, subscription_status, stripe_subscription_id FROM orgs WHERE id=?`, [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: "org_not_found", message: "That organization does not exist." });
  const org = rows[0];
  if (!org.stripe_subscription_id) {
    return res.status(409).json({
      error: "no_subscription",
      message: `${org.name} has no Stripe subscription to move. Close them first, then move them onto the test price.`,
    });
  }

  // A dollar is still a charge, so the amount is CHECKED before an org is put
  // on it — the same rule as every other price in this file.
  try {
    const price = await billingStripe.prices.retrieve(priceId);
    if (price.unit_amount !== 100 || price.currency !== "usd" || !price.recurring) {
      return res.status(400).json({
        error: "internal_price_wrong",
        message: `${PRICING.INTERNAL_TEST.env} does not point at a recurring $1 USD price. Fix it before using it.`,
      });
    }
  } catch (err) {
    if (handleBillingConfigError(err, res, { plan: PRICING.INTERNAL_TEST.id, surface: "internal test price" })) return;
    throw err;
  }

  const sub = await billingStripe.subscriptions.retrieve(org.stripe_subscription_id);
  const itemId = sub && sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].id;
  if (!itemId) return res.status(409).json({ error: "subscription_unreadable", message: "That subscription has no line to move." });
  await billingStripe.subscriptions.update(org.stripe_subscription_id, {
    items: [{ id: itemId, price: priceId }],
    proration_behavior: "none",
    metadata: { plan: PRICING.INTERNAL_TEST.id, movedBy: req.user.email },
  });
  await run(`UPDATE orgs SET plan=? WHERE id=?`, [PRICING.INTERNAL_TEST.id, org.id]);
  console.log(`[internal-price] ${org.id} (${org.name}) moved onto the $1 price by ${req.user.email}`);
  res.json({ ok: true, orgId: org.id, orgName: org.name, plan: PRICING.INTERNAL_TEST.id, monthlyUsd: PRICING.INTERNAL_TEST.monthlyUsd });
}));

// ── Admin (super admin only) ───────────────────────────────────────────────
// ADMIN-CLEAN: WHAT EACH ORG IS AND WHAT IT REALLY PAYS. MRR used to be a
// plan's list price for any org whose status read "active", so the two demo
// orgs counted as $998 of revenue while Steward had no paying customer. Now
// every org has a kind (orgKind.js), only customers and prospect trials count,
// and MRR is the amount on the org's live Stripe subscription
// (`billing_mrr_cents`, written by the billing webhook), never a list price.
// (ORG_KIND is required at the top of the file.)

// Facts orgKind.inferKind reads, for every org at once: one grouped query each.
async function orgKindFacts() {
  const [users, payments, realDonors] = await Promise.all([
    query("SELECT org_id, email FROM users WHERE deactivated_at IS NULL", []),
    query("SELECT org_id, COUNT(*) AS c, COALESCE(SUM(amount_paid_cents),0) AS cents FROM platform_payments GROUP BY org_id", []),
    query("SELECT org_id, COUNT(*) AS c FROM donors WHERE deleted_at IS NULL AND COALESCE(is_sample,false) = false GROUP BY org_id", []),
  ]);
  const u = new Map();
  for (const r of users) { if (!u.has(r.org_id)) u.set(r.org_id, []); u.get(r.org_id).push({ email: r.email }); }
  const pay = new Map(payments.map(r => [r.org_id, { count: parseInt(r.c, 10), cents: parseInt(r.cents, 10) }]));
  const real = new Map(realDonors.map(r => [r.org_id, parseInt(r.c, 10)]));
  return orgId => ({
    users: u.get(orgId) || [],
    payments: pay.get(orgId)?.count || 0,
    paidCents: pay.get(orgId)?.cents || 0,
    realDonors: real.get(orgId) || 0,
  });
}

// One org row, with its kind, why, and what it pays. Every console list and
// Metrics read this, so the list and the numbers never disagree.
function withKind(org, facts) {
  const k = ORG_KIND.inferKind(org, facts);
  const mrrCents = ORG_KIND.orgMrrCents(org, k.kind);
  return {
    ...org,
    kind: k.kind, kind_label: ORG_KIND.KIND_LABEL[k.kind], kind_source: k.source, kind_reason: k.reason,
    demo: ORG_KIND.isDemoOrg(org),   // FIX-50: the one rule, so the console's "Demo" label cannot disagree
    counted: ORG_KIND.countsAsCustomer(k.kind) && !org.archived_at,
    archived: !!org.archived_at,
    payment_count: facts.payments, paid_cents: facts.paidCents, real_donor_count: facts.realDonors,
    monthly_revenue_cents: mrrCents,
    monthly_revenue: mrrCents / 100,
  };
}

// What stops a permanent delete. An org with a subscription, a payment or a
// real donor is only ever archived (ADMIN-CLEAN rule; the script reads the same).
function deleteBlockers(org, facts) {
  const out = [];
  if (org.stripe_subscription_id) out.push("it has a Stripe subscription");
  if (facts.payments > 0) out.push(`it has ${facts.payments} paid Steward invoice${facts.payments === 1 ? "" : "s"}`);
  if (facts.realDonors > 0) out.push(`it has ${facts.realDonors} real (non-sample) donor${facts.realDonors === 1 ? "" : "s"}`);
  if (ORG_KIND.DEMO_ORG_IDS.includes(org.id)) out.push("it is one of the demo orgs");
  return out;
}

async function orgWithMetrics(org) {
  const [donors, grants, users, lastActive, facts] = await Promise.all([
    query("SELECT COUNT(*) AS c FROM donors WHERE org_id=? AND deleted_at IS NULL", [org.id]),
    query("SELECT COUNT(*) AS c FROM grants WHERE org_id=?", [org.id]),
    query("SELECT COUNT(*) AS c FROM users WHERE org_id=?", [org.id]),
    query("SELECT MAX(created_at) AS t FROM interactions WHERE org_id=?", [org.id]),
    orgKindFacts(),
  ]);
  const f = facts(org.id);
  return {
    ...withKind(org, f),
    donor_count:    parseInt(donors[0].c, 10),
    grant_count:    parseInt(grants[0].c, 10),
    user_count:     parseInt(users[0].c, 10),
    last_active:    lastActive[0]?.t || null,
    delete_blockers: deleteBlockers(org, f),
  };
}

// SCALE-1 · A JOB THAT FAILED FIVE TIMES STOPS, AND IS LISTED HERE with its
// org and its error. Retry puts it back on the queue with its tries reset.
app.get("/admin/jobs/failed", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const JQ = require("../server/jobs/jobQueue");
  res.json({ jobs: await JQ.deadJobs(200), health: await JQ.refreshHealth() });
}));
app.post("/admin/jobs/:id/retry", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const out = await require("../server/jobs/jobQueue").retry(req.params.id);
  if (!out) return res.status(404).json({ error: "not_found" });
  res.json({ ok: true, ...out });
}));

app.get("/admin/orgs", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  // One grouped aggregate per table instead of 4 queries per org (was N+1 —
  // Promise.all(orgs.map(orgWithMetrics))). orgWithMetrics stays for the
  // single-org GET /admin/orgs/:id, where per-org queries are fine.
  const [orgs, donorCounts, grantCounts, userCounts, lastActives, facts] = await Promise.all([
    query("SELECT * FROM orgs ORDER BY created_at DESC", []),
    query("SELECT org_id, COUNT(*) AS c FROM donors WHERE deleted_at IS NULL GROUP BY org_id", []),
    query("SELECT org_id, COUNT(*) AS c FROM grants GROUP BY org_id", []),
    query("SELECT org_id, COUNT(*) AS c FROM users GROUP BY org_id", []),
    query("SELECT org_id, MAX(created_at) AS t FROM interactions GROUP BY org_id", []),
    orgKindFacts(),
  ]);
  const byOrg = (rows, col) => new Map(rows.map(r => [r.org_id, r[col]]));
  const dMap = byOrg(donorCounts, "c"), gMap = byOrg(grantCounts, "c"),
        uMap = byOrg(userCounts, "c"), aMap = byOrg(lastActives, "t");
  res.json(orgs.map(org => {
    const f = facts(org.id);
    return {
      ...withKind(org, f),
      donor_count:    parseInt(dMap.get(org.id) || 0, 10),
      grant_count:    parseInt(gMap.get(org.id) || 0, 10),
      user_count:     parseInt(uMap.get(org.id) || 0, 10),
      last_active:    aMap.get(org.id) || null,
      delete_blockers: deleteBlockers(org, f),
    };
  }));
}));

// The plan line Jonathan set, or the default (orgKind.DEFAULT_TARGET).
async function mrrTarget() {
  const rows = await query("SELECT value FROM admin_settings WHERE key='mrr_target'", []).catch(() => []);
  const v = rows[0]?.value;
  return v && v.start && v.start.month ? v : ORG_KIND.DEFAULT_TARGET;
}

// CLOCK-1: Steward's own months are cut at midnight in Steward's zone (the
// default org zone, New York), not at the server's or the database's midnight.
const STEWARD_CAL = { timezone: orgTime.DEFAULT_TZ };
const monthKey = d => orgTime.orgToday(STEWARD_CAL, d).slice(0, 7);
const monthStart = key => orgTime.localToInstant(`${key}-01T00:00`, STEWARD_CAL.timezone);
const monthEnd = key => { const [y, m] = key.split("-").map(Number);
  return new Date(monthStart(m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`).getTime() - 1); };

// Paying customers and MRR at the end of each month, from paid Steward
// invoices: an org counts in month M when a paid invoice's period covers the
// last moment of M (the current month: now). Its MRR is that invoice's
// monthly amount. Then the target line runs on through the plan's last month.
function mrrByMonth(payments, countedIds, target, now = new Date()) {
  const thisKey = monthKey(now);
  const first = payments.length
    ? monthKey(new Date(Math.min(...payments.map(p => new Date(p.paid_at).getTime()))))
    : thisKey;
  const startKey = [first, "2026-10"].sort()[0];
  const lastKey = [thisKey, target.through || "2027-12"].sort().reverse()[0];
  const out = [];
  let [y, m] = startKey.split("-").map(Number);
  for (let guard = 0; guard < 60; guard++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (key > lastKey) break;
    const future = key > thisKey;
    const at = key === thisKey ? now : monthEnd(key);
    let customers = null, mrrCents = null;
    if (!future) {
      const latest = new Map();
      for (const p of payments) {
        if (!countedIds.has(p.org_id)) continue;
        const start = new Date(p.period_start || p.paid_at).getTime();
        const end = p.period_end ? new Date(p.period_end).getTime() : new Date(p.paid_at).getTime() + 31 * 86400000;
        if (start <= at.getTime() && end >= at.getTime()) {
          const prev = latest.get(p.org_id);
          if (!prev || new Date(p.paid_at) > new Date(prev.paid_at)) latest.set(p.org_id, p);
        }
      }
      customers = latest.size;
      mrrCents = [...latest.values()].reduce((s, p) => s + Number(p.monthly_cents || 0), 0);
    }
    out.push({ month: key, customers, mrr_cents: mrrCents, target: ORG_KIND.targetFor(key, target) });
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

const METRIC_DEFINITIONS = {
  mrr: "The monthly amount on every live Stripe subscription (active or past due) of a Customer or Prospect trial org. Never a plan's list price.",
  arr: "MRR times twelve.",
  paying: "Customer and Prospect trial orgs with a live Stripe subscription that has a monthly amount above zero.",
  trialing: "Customer and Prospect trial orgs whose subscription status is trialing.",
  churned: "Customer and Prospect trial orgs whose subscription ended (canceled or unpaid).",
  conversion: "Paying orgs divided by paying plus churned orgs.",
  left_out: "Demo, Internal test and Fixture orgs, and archived orgs. They never count.",
  counted: "Customer and Prospect trial orgs that are not archived: the only orgs Metrics counts.",
};

app.get("/admin/metrics", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const [orgs, facts, target, payments] = await Promise.all([
    query("SELECT * FROM orgs", []),
    orgKindFacts(),
    mrrTarget(),
    query("SELECT org_id, amount_paid_cents, monthly_cents, period_start, period_end, paid_at FROM platform_payments", []),
  ]);
  const now = new Date();
  const startOfMonth = monthStart(monthKey(now));
  const startOfLastMonth = monthStart(orgTime.orgPeriodBounds(STEWARD_CAL, "month", -1, now).start.slice(0, 7));

  const all = orgs.map(o => withKind(o, facts(o.id)));
  const counted = all.filter(o => o.counted);
  const leftOut = all.filter(o => !o.counted);
  // A row a number opens: enough to recognise the org and check the amount.
  const row = o => ({ id: o.id, name: o.name, kind: o.kind, kind_label: o.kind_label, plan: o.plan,
    subscription_status: o.subscription_status, monthly_revenue_cents: o.monthly_revenue_cents,
    stripe_subscription_id: o.stripe_subscription_id || null, created_at: o.created_at, trial_ends_at: o.trial_ends_at,
    reason: o.kind_reason });

  const paying = counted.filter(o => o.monthly_revenue_cents > 0);
  const trialing = counted.filter(o => o.subscription_status === "trialing");
  const churned = counted.filter(o => ORG_KIND.ENDED_STATUSES.has(o.subscription_status));
  const mrrCents = paying.reduce((s, o) => s + o.monthly_revenue_cents, 0);

  const trialDaysLeft = trialing.map(o => {
    if (!o.trial_ends_at) return 30;
    return Math.max(0, Math.ceil((new Date(o.trial_ends_at) - Date.now()) / 86400000));
  });
  const avgTrialDays = trialDaysLeft.length ? Math.round(trialDaysLeft.reduce((a, b) => a + b, 0) / trialDaysLeft.length) : 0;
  const countedIds = new Set(counted.map(o => o.id));
  const newThisMonth = counted.filter(o => new Date(o.created_at) >= startOfMonth);
  const newLastMonth = counted.filter(o => new Date(o.created_at) >= startOfLastMonth && new Date(o.created_at) < startOfMonth);

  const [donors, grants, interactions] = await Promise.all([
    query("SELECT org_id, COUNT(*) AS c FROM donors WHERE deleted_at IS NULL GROUP BY org_id", []),
    query("SELECT org_id, COUNT(*) AS c FROM grants GROUP BY org_id", []),
    query("SELECT org_id, COUNT(*) AS c FROM interactions GROUP BY org_id", []),
  ]);
  const sumCounted = rows => rows.reduce((s, r) => s + (countedIds.has(r.org_id) ? parseInt(r.c, 10) : 0), 0);

  const leftOutBy = { demo: 0, internal_test: 0, fixture: 0, archived: 0 };
  for (const o of leftOut) {
    if (o.archived) leftOutBy.archived++;
    else leftOutBy[o.kind] = (leftOutBy[o.kind] || 0) + 1;
  }
  const parts = [["demo", "demo"], ["internal_test", "internal test"], ["fixture", "fixture"], ["archived", "archived"]]
    .filter(([k]) => leftOutBy[k] > 0).map(([k, w]) => `${leftOutBy[k]} ${w}`);
  const leftOutSentence = leftOut.length
    ? `Left out ${leftOut.length} org${leftOut.length === 1 ? "" : "s"} that are not customers: ${parts.join(", ")}.`
    : "Every org counts: none is a demo, internal test, fixture or archived.";

  const byPlan = {};
  for (const o of paying) {
    const p = o.plan || "unknown";
    byPlan[p] = byPlan[p] || { plan: p, count: 0, mrr_cents: 0 };
    byPlan[p].count++; byPlan[p].mrr_cents += o.monthly_revenue_cents;
  }

  res.json({
    total_orgs: orgs.length,
    counted_orgs: counted.length,
    left_out: leftOutBy,
    left_out_count: leftOut.length,
    left_out_sentence: leftOutSentence,
    paying_customers: paying.length,
    active_subscriptions: paying.length,
    trialing: trialing.length,
    churned: churned.length,
    mrr_cents: mrrCents,
    mrr: mrrCents / 100,
    arr: (mrrCents * 12) / 100,
    avg_trial_days_remaining: avgTrialDays,
    trial_conversion_rate: (paying.length + churned.length) > 0
      ? Math.round((paying.length / (paying.length + churned.length)) * 100)
      : 0,
    new_orgs_this_month: newThisMonth.length,
    new_orgs_last_month: newLastMonth.length,
    total_donors: sumCounted(donors),
    total_grants: sumCounted(grants),
    total_interactions: sumCounted(interactions),
    by_plan: Object.values(byPlan).sort((a, b) => b.mrr_cents - a.mrr_cents),
    by_month: mrrByMonth(payments, countedIds, target, now),
    target,
    definitions: METRIC_DEFINITIONS,
    // EVERY NUMBER OPENS (REPORTS-4): the rows behind each headline, footing.
    rows: {
      mrr: paying.map(row), paying: paying.map(row), trialing: trialing.map(row), churned: churned.map(row),
      conversion: [...paying, ...churned].map(row), counted: counted.map(row), left_out: leftOut.map(row),
      new_this_month: newThisMonth.map(row), new_last_month: newLastMonth.map(row),
    },
  });
}));

// The plan line. Jonathan sets where it starts and how fast it climbs.
app.post("/admin/metrics/target", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const b = req.body || {};
  const month = String(b.startMonth || "").trim();
  const through = String(b.through || "").trim();
  const customers = Number(b.startCustomers), monthlyNet = Number(b.monthlyNet);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(through) || through < month)
    return res.status(400).json({ error: "bad_target", message: "Give the first milestone month and the last month as YYYY-MM, the last on or after the first." });
  if (!Number.isFinite(customers) || customers < 0 || !Number.isFinite(monthlyNet) || monthlyNet < 0)
    return res.status(400).json({ error: "bad_target", message: "Customers and net new a month are numbers, zero or more." });
  const value = { start: { month, customers: Math.round(customers) }, monthlyNet: Math.round(monthlyNet), through };
  await run(`INSERT INTO admin_settings (key, value, updated_at, updated_by) VALUES ('mrr_target', ?, NOW(), ?)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
    [JSON.stringify(value), req.user.userId]);
  res.json({ ok: true, target: value });
}));

// Kind, archive and undo. Each is one POST; the audit trail records it.
// FIX-50: Kind is the only thing that makes an org a demo (orgKind.isDemoOrg);
// the trigger in db.js copies it to is_demo_org. Leaving Demo turns donor mail
// OFF: an org that was fiction does not start mailing until somebody ticks the
// switch (INCIDENT 2026-09-22). Going into Demo remembers the Kind it left, so
// the Demo switch turned off again puts it back.
async function setOrgKind(req, orgId, kind) {
  const [org] = await query("SELECT id, name, org_kind, org_kind_before_demo FROM orgs WHERE id=?", [orgId]);
  if (!org) return null;
  const wasDemo = ORG_KIND.isDemoOrg(org);
  const sets = ["org_kind=?", "org_kind_set_at=NOW()", "org_kind_set_by=?"];
  const params = [kind, req.user.userId];
  if (kind === "demo" && !wasDemo) { sets.push("org_kind_before_demo=?"); params.push(org.org_kind); }
  if (kind !== "demo" && wasDemo) sets.push("emails_enabled=FALSE", "org_kind_before_demo=NULL");
  await run(`UPDATE orgs SET ${sets.join(", ")} WHERE id=?`, [...params, orgId]);
  clearOrgMailGate(orgId);
  req.audit.forOrg(orgId);
  req.audit.entity("org setting", orgId, `Kind for ${org.name}`);
  req.audit.before({ kind: org.org_kind || null, demo: wasDemo });
  req.audit.after({ kind, demo: kind === "demo" });
  console.log(`[kind] ${orgId} kind ${org.org_kind || "unset"} -> ${kind || "unset"}, by ${req.user.email || req.user.userId}`);
  return org;
}
app.post("/admin/orgs/:id/kind", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const kind = req.body?.kind;
  if (kind !== null && !ORG_KIND.KINDS.includes(kind))
    return res.status(400).json({ error: "bad_kind", message: `Kind is one of: ${ORG_KIND.KINDS.map(k => ORG_KIND.KIND_LABEL[k]).join(", ")}.` });
  req.audit.action("set kind");
  if (!await setOrgKind(req, req.params.id, kind)) return res.status(404).json({ error: "Org not found" });
  res.json({ ok: true, kind, demo: kind === "demo", mail: await adminMailPayload(req.params.id) });
}));
// FIX-50 · THE DEMO SWITCH. On sets Kind to Demo; off puts back the Kind the
// org had before (or Steward's guess, which is never Demo).
app.post("/admin/orgs/:id/demo", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const on = req.body?.on;
  if (typeof on !== "boolean") return res.status(400).json({ error: "on (boolean) required" });
  const [org] = await query("SELECT id, org_kind, org_kind_before_demo FROM orgs WHERE id=?", [req.params.id]);
  if (!org) return res.status(404).json({ error: "Org not found" });
  const kind = on ? "demo"
    : ORG_KIND.isDemoOrg(org) ? (org.org_kind_before_demo && org.org_kind_before_demo !== "demo" ? org.org_kind_before_demo : null)
    : org.org_kind;
  req.audit.action(on ? "turned demo on" : "turned demo off");
  if (ORG_KIND.isDemoOrg(org) !== on) await setOrgKind(req, org.id, kind);
  res.json({ ok: true, demo: on, kind, mail: await adminMailPayload(org.id) });
}));

app.post("/admin/orgs/:id/archive", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const r = await run("UPDATE orgs SET archived_at=COALESCE(archived_at, NOW()), archived_by=? WHERE id=?",
    [req.user.userId, req.params.id]);
  if (!r.changes) return res.status(404).json({ error: "Org not found" });
  res.json({ ok: true, archived: true });
}));

app.post("/admin/orgs/:id/unarchive", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const r = await run("UPDATE orgs SET archived_at=NULL, archived_by=NULL WHERE id=?", [req.params.id]);
  if (!r.changes) return res.status(404).json({ error: "Org not found" });
  res.json({ ok: true, archived: false });
}));

app.get("/admin/orgs/:id", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const orgs = await query("SELECT * FROM orgs WHERE id=?", [req.params.id]);
  if (!orgs.length) return res.status(404).json({ error: "Org not found" });
  const org = await orgWithMetrics(orgs[0]);

  const [users, recentActivity, sequences, enrollments] = await Promise.all([
    // deactivated_at rides along so the console can tell a live admin from a
    // removed one - the close screen has to name the person a link will
    // actually reach, and a removed user reaches nobody.
    query("SELECT id, name, email, role, created_at, deactivated_at FROM users WHERE org_id=? ORDER BY created_at ASC", [req.params.id]),
    query(`SELECT i.type, i.note, i.date, i.created_at, d.name AS donor_name
           FROM interactions i JOIN donors d ON i.donor_id = d.id
           WHERE i.org_id=? ORDER BY i.created_at DESC LIMIT 10`, [req.params.id]),
    query("SELECT COUNT(*) AS c FROM sequences WHERE org_id=?", [req.params.id]),
    query("SELECT COUNT(*) AS c FROM sequence_enrollments WHERE org_id=?", [req.params.id]),
  ]);
  res.json({
    ...org,
    users,
    recent_activity: recentActivity,
    sequence_count: parseInt(sequences[0].c, 10),
    enrollment_count: parseInt(enrollments[0].c, 10),
  });
}));

app.post("/admin/orgs/:id/extend-trial", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const { days } = req.body;
  const n = parseInt(days, 10);
  if (!days || isNaN(n) || n <= 0) return res.status(400).json({ error: "days (positive integer) required" });
  // Extend from whichever is later: the current trial end or now — extending
  // a long-expired trial by 7 days must land in the future, not still in the
  // past. If checkTrialExpiry already flipped the org to trial_expired
  // (read_only), restore trialing so the extension actually grants access.
  // REDTEAM-2: the days are a bound integer (make_interval), never text.
  const result = await run(
    `UPDATE orgs SET
       trial_ends_at = GREATEST(COALESCE(trial_ends_at, NOW()), NOW()) + make_interval(days => ?),
       subscription_status = CASE WHEN subscription_status = 'trial_expired' THEN 'trialing' ELSE subscription_status END
     WHERE id = ?`,
    [n, req.params.id]
  );
  if (!result.changes) return res.status(404).json({ error: "Org not found" });
  const orgs = await query("SELECT * FROM orgs WHERE id=?", [req.params.id]);
  res.json(orgs[0]);
}));

// PRICING-2: price terms are set in one place, /ops → Pricing (org_price_terms,
// each with a reason and the actor stamp). The super-admin custom price that
// PRICING-1 kept here is retired; a price it already set (orgs.custom_price_cents)
// is still honoured as a negotiated rate by shared/pricing.js priceFor.
app.post("/admin/orgs/:id/custom-price", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  res.status(410).json({ error: "moved_to_ops", message: "Price terms are set on /ops, Pricing, with a reason for each. Nothing changed here." });
}));

app.post("/admin/orgs/:id/change-plan", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const { plan, foundingPartner } = req.body;
  // CKRH-1 — the list was written before the tiers existed and had gone stale:
  // Seed, Sapling and Orchard are what the pricing page sells, and a super
  // admin could not name any of them here. It is now the LEGACY list plus
  // whatever `shared/pricing.js` currently holds, so the one price list stays the
  // one price list and this route cannot drift from it again.
  const tierIds = [];
  for (const t of [...(PRICING.TIERS || []), ...(PRICING.LEGACY_TIERS || [])]) { tierIds.push(t.id, `${t.id}_monthly`, `${t.id}_yearly`); }
  const valid = ["trial", "core", "team", "founding", "seed", "growth", "impact", ...tierIds];
  if (!valid.includes(plan)) return res.status(400).json({ error: "Invalid plan" });

  // GRANTING A PLAN DOES NOT END A FREE TRIAL THAT IS STILL RUNNING. An
  // invoice-only customer is put on their plan on day ONE — the plan is what
  // they have agreed to pay for, and the thirty days is when they start paying
  // for it. Flattening `trialing` to `active` here charged that customer
  // nothing (there is no subscription) but told Settings, the band check and
  // `orgPlanTier` that the free period was over on the day it began.
  const [before] = await query(
    "SELECT subscription_status, trial_ends_at FROM orgs WHERE id=?", [req.params.id]);
  if (!before) return res.status(404).json({ error: "Org not found" });
  const trialRunning = before.subscription_status === "trialing"
    && before.trial_ends_at && new Date(before.trial_ends_at).getTime() > Date.now();
  const status = (plan === "trial" || trialRunning) ? "trialing" : "active";

  const sets = ["plan=?", "subscription_status=?"], params = [plan, status];
  // The founding discount is a COUPON that follows the org across bands
  // (GTM-1b), so it is a flag on the org and not a plan of its own.
  if (foundingPartner !== undefined) { sets.push("founding_partner=?"); params.push(foundingPartner === true); }
  params.push(req.params.id);
  await run(`UPDATE orgs SET ${sets.join(", ")} WHERE id=?`, params);
  const orgs = await query("SELECT * FROM orgs WHERE id=?", [req.params.id]);
  res.json(orgs[0]);
}));

// ── INCIDENT 2026-09-22 — THE ORG-LEVEL MAIL SWITCH ───────────────────────
// The lever that did not exist on the night. Super-admin rather than org-admin
// on purpose: the orgs this is for are demo and provisioned ones, whose own
// "admin" is either nobody or a prospect who has not signed in yet, and
// turning mail back on for an org full of invented people is an operator
// decision that should be made by someone who can see what is in it.
//
// Every flip is logged with an actor. Silently changing whether an
// organisation can contact its donors is not something to do without a trace.
app.post("/admin/orgs/:id/email-switch", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const orgId = req.params.id;
  const [org] = await query("SELECT id, name, emails_enabled, org_kind FROM orgs WHERE id=?", [orgId]);
  if (!org) return res.status(404).json({ error: "Org not found" });

  const { emailsEnabled, isDemoOrg } = req.body || {};
  if (emailsEnabled === undefined && isDemoOrg === undefined) {
    return res.status(400).json({ error: "emailsEnabled and/or isDemoOrg (boolean) required" });
  }
  if (emailsEnabled !== undefined && typeof emailsEnabled !== "boolean") {
    return res.status(400).json({ error: "emailsEnabled must be a boolean" });
  }
  if (isDemoOrg !== undefined && typeof isDemoOrg !== "boolean") {
    return res.status(400).json({ error: "isDemoOrg must be a boolean" });
  }

  // FIX-53: this older lever can only turn mail OFF. Turning Donor mail on is
  // the admin console's Mail switches (POST /admin/orgs/:id/mail-switches),
  // which asks to confirm and records who and when. It is the one way on.
  if (emailsEnabled === true) {
    return res.status(409).json({
      error: "mail_on_is_the_console_switch",
      message: "Turn Donor mail on from Mail switches in the admin console. It asks you to confirm and records who turned it on.",
    });
  }
  const wasDemo = ORG_KIND.isDemoOrg(org);
  const willBeDemo  = isDemoOrg  !== undefined ? isDemoOrg  : wasDemo;
  const willBeOn    = emailsEnabled !== undefined ? false : org.emails_enabled !== false;

  if (willBeDemo !== wasDemo) await setOrgKind(req, orgId, willBeDemo ? "demo" : null);
  if (emailsEnabled === false) {
    const [me] = await query("SELECT name, email FROM users WHERE id=?", [req.user.userId]);
    await run(`UPDATE orgs SET emails_enabled=FALSE, donor_mail_set_at=NOW(), donor_mail_set_by=?, donor_mail_set_by_name=? WHERE id=?`,
      [req.user.userId, (me && (me.name || me.email)) || "Super-admin", orgId]);
  }

  clearOrgMailGate(orgId);   // an operator flip takes effect now, not in five seconds
  console.log(`[mail-switch] ${orgId} (${org.name}) emails_enabled=${willBeOn} demo=${willBeDemo} ` +
              `by ${req.user.email || req.user.userId}`);

  const [after] = await query("SELECT id, name, emails_enabled, is_demo_org FROM orgs WHERE id=?", [orgId]);
  res.json({ ok: true, org: after });
}));

// ── MAIL-1: ONE ORG'S MAIL, AS A SUPER-ADMIN SEES IT ─────────────────────
// Onboarded or not, the donor-mail switch, the sending identity, and what each
// family of mail would do right now, in sentences (mailPolicy.js decides; this
// only reports it). A demonstration org shows everything locked, with why.
const mailPolicy = require("../server/mail/mailPolicy");
async function adminMailPayload(orgId) {
  const [org] = await query(
    `SELECT id, name, emails_enabled, staff_mail_enabled, billing_mail_enabled, onboarded_at, onboarded_via, onboarded_by_name, org_kind,
            staff_mail_set_at, staff_mail_set_by_name, donor_mail_set_at, donor_mail_set_by_name,
            sending_domain, sending_domain_status, sending_from_email FROM orgs WHERE id=?`, [orgId]);
  if (!org) return null;
  const demo = mailPolicy.orgMailDecision(org, mailPolicy.CATEGORY.DONOR).reason === "demo_org";
  const ident = await orgSendingIdentity(orgId).catch(() => null);
  const families = {};
  for (const c of ["staff", "donor", "account", "billing", "jonathan", "onboarding"]) {
    const d = mailPolicy.orgMailDecision(org, c);
    families[c] = { sends: d.send, sentence: d.send ? "Sends." : mailPolicy.REASON_SENTENCE[d.reason] || "Does not send." };
  }
  return {
    orgId: org.id, name: org.name,
    onboarded: !!org.onboarded_at, onboardedAt: org.onboarded_at || null,
    onboardedHow: !org.onboarded_at ? null
      : String(org.onboarded_via || "").startsWith("import:") ? "Their first donor file was imported."
      : `Marked onboarded by ${org.onboarded_by_name || "a super-admin"}.`,
    donorMailOn: org.emails_enabled !== false,
    // FIX-48: the three switches as they read now. Sign-in mail has none.
    switches: mailPolicy.mailSwitches(org),
    // FIX-53: who turned each one on and when, or that it has been off since
    // the org was made. One sentence per switch, shown under it.
    switchSince: mailPolicy.switchSince(org),
    turnOnSentence: mailPolicy.TURN_ON_SENTENCE,
    demo, locked: demo,
    lockedSentence: demo ? mailPolicy.REASON_SENTENCE.demo_org + " Sign-in mail to its own logins still goes." : null,
    domain: {
      status: org.sending_domain_status || "none", domain: org.sending_domain || null,
      from: ident ? ident.from : null,
      sentence: ident && ident.verified ? `Mail goes out from ${ident.address}, the organization's own verified domain.`
        : org.sending_domain ? `${org.sending_domain} is not verified yet, so mail goes out from Steward's address with the organization's name on it.`
        : "No sending domain, so mail goes out from Steward's address with the organization's name on it.",
    },
    families,
    waitsForOnboarding: mailPolicy.waitsForOnboarding(),
    // SEND-GATE-2: the emails the org turned on, who gets each and the next 7
    // days, read-only, so turning Donor mail on says exactly what starts.
    emailTypes: await require("./mailTypes").adminTypes(org.id).catch(() => null),
  };
}
app.get("/admin/orgs/:id/mail", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const out = await adminMailPayload(req.params.id);
  if (!out) return res.status(404).json({ error: "Org not found" });
  res.json(out);
}));
// FIX-48 · STAFF, DONOR AND BILLING MAIL, EACH ITS OWN SWITCH. Super-admin
// only, like the incident switch above, and logged by the one audit write
// (middleware/auditTrail.js) with what each switch was and became. Donor mail
// is emails_enabled, so turning it on for an org still marked demo is refused
// exactly as /email-switch refuses it. Setting any switch writes all three as
// they read now, so staff mail stops following donor mail from the first
// click. Sign-in mail is not a switch: it always goes.
// FIX-53: THIS IS THE ONE WAY ON. Every org starts with Staff and Donor mail
// off, and no other code path writes either one ON (tests/fix53-mail-off.test.js
// scans for it). Turning one on needs `confirm: true`, which the console sends
// only after the person reads what it will allow; each switch that moves
// records who moved it and when, for the console's label.
app.post("/admin/orgs/:id/mail-switches", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const [org] = await query(`SELECT id, name, emails_enabled, staff_mail_enabled, billing_mail_enabled, org_kind FROM orgs WHERE id=?`, [req.params.id]);
  if (!org) return res.status(404).json({ error: "Org not found" });
  const body = req.body || {};
  const asked = ["staff", "donor", "billing"].filter(k => body[k] !== undefined);
  if (!asked.length) return res.status(400).json({ error: "staff, donor and/or billing (boolean) required" });
  for (const k of asked) if (typeof body[k] !== "boolean") return res.status(400).json({ error: `${k} must be a boolean` });
  const before = mailPolicy.mailSwitches(org);
  const after = { ...before };
  for (const k of asked) after[k] = body[k];
  if (after.donor && !before.donor && ORG_KIND.isDemoOrg(org)) {
    return res.status(409).json({ error: "This org is still marked as a demo org. Clear the demo mark first if its data is real now." });
  }
  const turningOn = ["staff", "donor"].filter(k => after[k] && !before[k]);
  if (turningOn.length && body.confirm !== true) {
    const starts = turningOn.includes("donor") ? (await require("./mailTypes").adminTypes(org.id).catch(() => null)) : null;
    return res.status(409).json({ error: "confirm_required", turningOn, willStart: starts ? starts.willStart : null,
      message: turningOn.map(k => mailPolicy.TURN_ON_SENTENCE[k]).join(" ") + (starts ? " " + starts.willStart : "") + " Send confirm: true to go ahead." });
  }
  const [me] = await query("SELECT name, email FROM users WHERE id=?", [req.user.userId]);
  const byName = (me && (me.name || me.email)) || "Super-admin";
  const stamp = k => before[k] !== after[k]
    ? `, ${k}_mail_set_at=NOW(), ${k}_mail_set_by=?, ${k}_mail_set_by_name=?` : "";
  const stampParams = ["staff", "donor"].flatMap(k => before[k] !== after[k] ? [req.user.userId, byName] : []);
  await run(`UPDATE orgs SET staff_mail_enabled=?, emails_enabled=?, billing_mail_enabled=?${stamp("staff")}${stamp("donor")} WHERE id=?`,
    [after.staff, after.donor, after.billing, ...stampParams, org.id]);
  clearOrgMailGate(org.id);   // takes effect now, not in five seconds
  // Filed in THAT org's log (as CLIENT-SAFE-1's privacy switch is), with each
  // switch before and after, so the diff names exactly what moved.
  const named = s => ({ staff_mail: s.staff, donor_mail: s.donor, billing_mail: s.billing });
  req.audit.forOrg(org.id);
  req.audit.entity("org setting", org.id, `Mail switches for ${org.name}`);
  req.audit.action("changed mail switches");
  req.audit.before(named(before));
  req.audit.after(named(after));
  console.log(`[mail-switches] ${org.id} ${JSON.stringify(after)} by ${req.user.email || req.user.userId}`);
  res.json(await adminMailPayload(org.id));
}));
// By hand, for an org whose donors came in some other way. Never on a demo org.
app.post("/admin/orgs/:id/mark-onboarded", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const before = await adminMailPayload(req.params.id);
  if (!before) return res.status(404).json({ error: "Org not found" });
  if (before.demo) return res.status(409).json({ error: before.lockedSentence });
  const [me] = await query("SELECT id, name, email FROM users WHERE id=?", [req.user.userId]);
  await run(`UPDATE orgs SET onboarded_at = NOW(), onboarded_via = 'super_admin', onboarded_by = ?, onboarded_by_name = ?
              WHERE id = ? AND onboarded_at IS NULL`,
    [req.user.userId, (me && (me.name || me.email)) || "Super-admin", req.params.id]);
  clearOrgMailGate(req.params.id);
  console.log(`[mail-1] ${req.params.id} marked onboarded by ${req.user.email || req.user.userId}`);
  res.json(await adminMailPayload(req.params.id));
}));
// A test of this org's sending identity, to the signed-in super-admin's OWN
// address and nobody else's. The address is read from the session, never the body.
app.post("/admin/orgs/:id/mail-test", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const info = await adminMailPayload(req.params.id);
  if (!info) return res.status(404).json({ error: "Org not found" });
  if (info.demo) return res.status(409).json({ error: info.lockedSentence });
  const [me] = await query("SELECT email FROM users WHERE id=?", [req.user.userId]);
  const to = me && me.email;
  if (!to) return res.status(400).json({ error: "Your account has no email address to send the test to." });
  if (!process.env.RESEND_API_KEY) return res.json({ sent: false, to, sentence: "No mail provider is configured, so nothing was sent." });
  const ident = await orgSendingIdentity(req.params.id);
  const { error } = await resend.emails.send({
    from: ident.from, ...(ident.replyTo ? { replyTo: ident.replyTo } : {}), to,
    subject: `Test from ${info.name}`,
    html: `<p>This is a test of how ${displayNameCase(info.name)}'s mail leaves Steward. It went only to you.</p><p>${info.domain.sentence}</p>`,
    _stewardOrgId: req.params.id, _stewardKind: "mail_test",
  });
  if (error) return res.json({ sent: false, to, sentence: `The mail provider did not accept it: ${error.message}` });
  res.json({ sent: true, to, sentence: `Sent to ${to} only.` });
}));

// ── PARITY-2 Part 5: QUICKBOOKS SYNC, PER ORG ────────────────────────────
// The founder's switch, not the org's: production QuickBooks keys need
// Intuit's app assessment, and until it is passed the connection is offered
// only to the organisations he turns it on for. Turning it off hides the
// Connect button and stops sending; it deletes nothing, and every gift already
// sent keeps its QuickBooks id.
app.post("/admin/orgs/:id/qbo-sync", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const [org] = await query("SELECT id, name FROM orgs WHERE id=?", [req.params.id]);
  if (!org) return res.status(404).json({ error: "Org not found" });
  if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "enabled (boolean) required" });
  await run("UPDATE orgs SET qbo_sync_enabled=? WHERE id=?", [req.body.enabled, org.id]);
  if (!req.body.enabled) await run("UPDATE orgs SET qbo_auto_sync=false WHERE id=?", [org.id]);
  res.json({ ok: true, orgId: org.id, qboSyncEnabled: req.body.enabled,
    sentence: req.body.enabled ? `QuickBooks sync is on for ${org.name}.` : `QuickBooks sync is off for ${org.name}. Nothing was deleted.` });
}));

// ── BUILD-96 Part 2 — CLEAR SAMPLE DATA, on somebody else's org ────────────
// org_justinsplace holds invented people under a real organisation's name.
// Before Allie's real export loads, all of that has to go and NOTHING else —
// her users, her five real funds, her vocabulary, the Welcome sequence
// definition and every setting stay exactly as they are.
//
// This is a super-admin action rather than a button in her Settings because
// the org is handed over already provisioned: she should never have to think
// about the fiction, only stop seeing it.
//
// GET first, always. A destructive action on someone else's data says what it
// is about to do before it does it.
app.get("/admin/orgs/:id/sample-data", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const orgs = await query("SELECT id, name FROM orgs WHERE id=?", [req.params.id]);
  if (!orgs.length) return res.status(404).json({ error: "Org not found" });
  const counts = await sampleDataMod.countSampleData(query, req.params.id);
  res.json({
    org: orgs[0],
    counts,
    // The guard, surfaced BEFORE the press rather than as an error after it.
    clearable: counts.realGifts === 0,
    blockedBy: counts.realGifts > 0
      ? `${counts.realGifts} gift${counts.realGifts === 1 ? "" : "s"} this org entered itself`
      : null,
  });
}));

app.post("/admin/orgs/:id/clear-sample-data", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const orgId = req.params.id;
  const orgs = await query("SELECT id, name FROM orgs WHERE id=?", [orgId]);
  if (!orgs.length) return res.status(404).json({ error: "Org not found" });
  if (!req.body || req.body.confirm !== true) return res.status(400).json({ error: "confirm: true required" });

  const counts = await sampleDataMod.countSampleData(query, orgId);

  // THE GUARD. A gift the provisioning path did not write means somebody has
  // started using this org, and clearing it is never what was meant — the
  // realistic accident is not a wrong click on the right org, it is the right
  // click on the wrong one. An audit row records the refusal too: a
  // near-miss on a customer's data is exactly the thing worth being able to
  // find afterwards.
  if (counts.realGifts > 0) {
    await auditSampleData(orgId, "refused", req.user, counts,
      { reason: "org has gifts the provisioning path did not write" });
    return res.status(409).json({
      error: `Refused: ${orgId} has ${counts.realGifts} gift${counts.realGifts === 1 ? "" : "s"} that the provisioning script did not write. This org has real data in it.`,
      counts,
    });
  }

  const { deleted, errors } = await sampleDataMod.clearSampleData({ query, run }, orgId);
  await run("DELETE FROM fin_funds WHERE org_id=? AND id IN (?,?,?)",
    [orgId, "fund_smpl_general", "fund_smpl_edu", "fund_smpl_capital"]).catch(() => {});

  if (errors.length) {
    await auditSampleData(orgId, "refused", req.user, counts, { errors, deleted, partial: true });
    return res.status(500).json({ error: "Some sample rows could not be removed", errors, deleted });
  }

  await auditSampleData(orgId, "cleared", req.user, counts, { deleted });
  const after = await sampleDataMod.countSampleData(query, orgId);
  res.json({ ok: true, before: counts, deleted, after });
}));

// Append-only. A write failure is logged and never fails the action it
// records — an audit row is evidence, not a permission (the BUILD-93
// convention, same as auditUserAdmin).
async function auditSampleData(orgId, action, actor, counts, detail) {
  try {
    await run(
      `INSERT INTO sample_data_audit (id, org_id, action, actor_user_id, actor_email, counts, detail)
       VALUES (?,?,?,?,?,?,?)`,
      [newId("sda"), orgId, action, actor?.userId || null, actor?.email || null,
       JSON.stringify(counts || {}), detail ? JSON.stringify(detail) : null]);
  } catch (err) {
    console.error("[sample-data] audit write failed (action continues):", err.message);
  }
}

app.delete("/admin/orgs/:id", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const { confirm, confirmName } = req.body || {};
  if (!confirm) return res.status(400).json({ error: "confirm: true required" });
  const orgs = await query("SELECT * FROM orgs WHERE id=?", [req.params.id]);
  if (!orgs.length) return res.status(404).json({ error: "Org not found" });
  const orgId = req.params.id;
  // ADMIN-CLEAN: PERMANENT DELETE IS ONLY FOR AN ORG WITH NOTHING REAL IN IT.
  // A Stripe subscription, a paid invoice or one real donor means archive,
  // never delete. And it asks twice: the second time is the org's own name.
  const blockers = deleteBlockers(orgs[0], (await orgKindFacts())(orgId));
  if (blockers.length) {
    return res.status(409).json({ error: "delete_refused", blockers,
      message: ["Steward will not delete", String(orgs[0].name), "because", blockers.join(" and ") + ".", "Archive it instead; that hides it and can be undone."].join(" ") });
  }
  if (String(confirmName || "").trim() !== String(orgs[0].name || "").trim()) {
    return res.status(400).json({ error: "confirm_name_required",
      message: `Type the org's name, ${orgs[0].name}, to delete it permanently.` });
  }
  // Cascade delete — order matters for FK constraints; .catch(() => {}) on each so a missing table never aborts.
  // donor_materials/planned_gifts/milestone_drafts/note_reminders reference
  // donor_id and MUST go before the `donors` delete below — found missing
  // from this cascade entirely (added in later sessions after this route
  // was written) while investigating a manually-deleted test org.
  await run("DELETE FROM sequence_enrollments WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM sequence_steps WHERE sequence_id IN (SELECT id FROM sequences WHERE org_id=?)", [orgId]).catch(() => {});
  await run("DELETE FROM sequences WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM custom_field_values WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM custom_fields WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM custom_field_events WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM custom_field_defs WHERE org_id=?", [orgId]).catch(() => {});
  // FIX-12 Part 5 — the audit rows are NOT deleted with the org. The log
  // promises seven years, and the org's history is exactly what somebody may
  // need after the org is gone. fin_audit_log has no foreign key to orgs any
  // more, so the org row below can go while its history stays.
  await run("DELETE FROM budgets WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM fin_transactions WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM fin_funds WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM fund_merges WHERE org_id=?", [orgId]).catch(() => {});   // TRUTH-3
  await run("DELETE FROM accounts WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM campaign_recipients WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM campaigns WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM event_attendees WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM events WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM grant_interactions WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM milestone_drafts WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM note_reminders WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM donor_materials WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM planned_gifts WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM portfolio_members WHERE org_id=?", [orgId]).catch(() => {});   // TOP100-1
  await run("DELETE FROM portfolio_lists WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM care_plans WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM care_templates WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM receipts WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM payment_recovery_events WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM recurring_subscriptions WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM interactions WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM gifts WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM donors WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM program_grants WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM programs WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM grants WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM volunteers WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM tasks WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM board_members WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM board_reports WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM invites WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM annual_fund_goals WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM fundraising_goals WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM impact_metrics WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM metric_snapshots WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM email_suppressions WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM financials WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM funds WHERE org_id=?", [orgId]).catch(() => {});
  // PARITY-2 Part 4: an auction's items, bidders and bids cascade from it.
  await run("DELETE FROM auctions WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM ai_log WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM gmail_connections WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM password_reset_tokens WHERE user_id IN (SELECT id FROM users WHERE org_id=?)", [orgId]).catch(() => {});
  await run("DELETE FROM users WHERE org_id=?", [orgId]).catch(() => {});
  // PARITY-2 Part 5: the accounting connection and what it sent go with the
  // org (the connection row was missing from this list since INT-2).
  for (const t of ["gift_bookkeeping_syncs", "bookkeeping_customers", "bookkeeping_deposits", "bookkeeping_connections"])
    await run(`DELETE FROM ${t} WHERE org_id=?`, [orgId]).catch(() => {});
  // SCALE-2: the stored answers (Home's figures, each person's Drift answer)
  // and the change rows that kept them honest go with the org.
  // SEND-GATE-1/2: held and sent automatic mail, staff confirms, skips and the
  // org's email switches all reference the org and go with it.
  for (const t of ["mail_blocked", "auto_mail_sent", "mail_skips", "org_mail_types", "send_confirms", "send_plans", "stored_insights", "stored_insights_parts"])
    await run(`DELETE FROM ${t} WHERE org_id=?`, [orgId]).catch(() => {});
  await run("DELETE FROM donor_drift WHERE org_id=?", [orgId]).catch(() => {});
  await run("DELETE FROM org_summary WHERE org_key=?", [orgId]).catch(() => {});
  await run("DELETE FROM org_changes WHERE org_key=?", [orgId]).catch(() => {});
  await run("DELETE FROM orgs WHERE id=?", [orgId]);
  res.json({ deleted: true });
}));

// ── Data integrity diagnostics (super admin) ────────────────────────────────
// Ad hoc maintenance tool: reports (and can fix) drift left behind by manual
// edits directly in the DB — orgs with no users left to log in, and TEXT
// columns that reference a user_id/donor "logged by" style but aren't real
// FK constraints, so deleting a user row via Table Editor never errors and
// silently leaves dangling references behind.
const DANGLING_USER_REF_CHECKS = [
  { table: "interactions", col: "created_by" },
  { table: "donors", col: "assigned_to" },
  { table: "donor_materials", col: "uploaded_by" },
  { table: "milestone_drafts", col: "reviewed_by" },
  { table: "note_reminders", col: "sent_by" },
  { table: "board_reports", col: "generated_by" },
  // fin_audit_log is NOT here: a removed user's id in the log is the point of
  // the log (FIX-12), and the append-only trigger would refuse the fix anyway.
  { table: "ai_log", col: "user_id" },
  { table: "invites", col: "invited_by" },
];
// NOT NULL + UNIQUE(user_id)/user_id columns — can't null these, the whole
// row is dead once the user is gone (an OAuth connection or reset token
// nobody can use), so a dangling reference here means DELETE the row, not
// null the column.
const DANGLING_USER_ROW_CHECKS = [
  { table: "gmail_connections", col: "user_id", hasOrgId: true },
  { table: "password_reset_tokens", col: "user_id", hasOrgId: false },
];

app.get("/admin/data-integrity", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const orphanedOrgs = await query(
    `SELECT o.id, o.name, o.created_at, o.stripe_customer_id, o.stripe_subscription_id, o.subscription_status, o.plan
     FROM orgs o WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.org_id = o.id) ORDER BY o.created_at DESC`,
    []
  );

  const danglingRefs = [];
  for (const c of DANGLING_USER_REF_CHECKS) {
    const rows = await query(
      `SELECT id, org_id, ${c.col} AS dangling_value FROM ${c.table}
       WHERE ${c.col} IS NOT NULL AND ${c.col} NOT IN (SELECT id FROM users)
       LIMIT 5`,
      []
    ).catch(() => []);
    const countRows = await query(
      `SELECT COUNT(*) AS c FROM ${c.table} WHERE ${c.col} IS NOT NULL AND ${c.col} NOT IN (SELECT id FROM users)`,
      []
    ).catch(() => [{ c: 0 }]);
    const count = parseInt(countRows[0]?.c || 0, 10);
    if (count > 0) danglingRefs.push({ table: c.table, column: c.col, count, samples: rows });
  }

  const danglingRows = [];
  for (const c of DANGLING_USER_ROW_CHECKS) {
    const cols = c.hasOrgId ? `id, org_id, ${c.col} AS dangling_value` : `id, ${c.col} AS dangling_value`;
    const rows = await query(
      `SELECT ${cols} FROM ${c.table} WHERE ${c.col} NOT IN (SELECT id FROM users) LIMIT 5`,
      []
    ).catch(() => []);
    const countRows = await query(
      `SELECT COUNT(*) AS c FROM ${c.table} WHERE ${c.col} NOT IN (SELECT id FROM users)`,
      []
    ).catch(() => [{ c: 0 }]);
    const count = parseInt(countRows[0]?.c || 0, 10);
    if (count > 0) danglingRows.push({ table: c.table, column: c.col, count, samples: rows });
  }

  res.json({ orphanedOrgs, danglingRefs, danglingRows });
}));

// Fixes only what's unambiguously safe: nulls a dangling "who did this"
// reference (never touches the parent row's real content), or deletes a
// row that is ENTIRELY about a now-nonexistent user (a dead OAuth
// connection, an unusable reset token) — never touches donors, gifts, or
// any row containing real org data.
app.post("/admin/data-integrity/fix", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const results = { nulled: [], deleted: [] };
  for (const c of DANGLING_USER_REF_CHECKS) {
    const affected = await run(
      `UPDATE ${c.table} SET ${c.col}=NULL WHERE ${c.col} IS NOT NULL AND ${c.col} NOT IN (SELECT id FROM users)`,
      []
    ).catch(() => ({ changes: 0 }));
    if (affected.changes) results.nulled.push({ table: c.table, column: c.col, count: affected.changes });
  }
  // donors.assigned_to_name is a paired display-name column with no FK
  // reference of its own — clear it wherever assigned_to just got nulled
  // above so the two don't fall out of sync (an assigned_to_name with no
  // assigned_to would otherwise look like a UI bug).
  await run(`UPDATE donors SET assigned_to_name=NULL WHERE assigned_to IS NULL AND assigned_to_name IS NOT NULL`, []).catch(() => {});
  await run(`UPDATE board_reports SET generated_by_name=NULL WHERE generated_by IS NULL AND generated_by_name IS NOT NULL`, []).catch(() => {});

  for (const c of DANGLING_USER_ROW_CHECKS) {
    const affected = await run(
      `DELETE FROM ${c.table} WHERE ${c.col} NOT IN (SELECT id FROM users)`,
      []
    ).catch(() => ({ changes: 0 }));
    if (affected.changes) results.deleted.push({ table: c.table, column: c.col, count: affected.changes });
  }
  res.json(results);
}));
async function linkOrgJoinsNetwork(orgId) {
  // Org just became portal-enabled/approved: link every verified account whose
  // email matches one of this org's donor records.
  const rows = await query(
    `SELECT DISTINCT LOWER(d.email) AS em FROM donors d
     WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.email IS NOT NULL AND d.email <> ''`, [orgId]);
  for (const r of rows) await linkEmailToAccounts(orgId, r.em);
}

// ── Admin review queue — a human approves EVERYTHING (auto-approve nothing) ─
app.get("/admin/network/applications", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const status = String(req.query.status || "pending");
  const rows = await query(
    `SELECT na.*, o.name AS org_name, o.org_slug, o.stripe_account_id, o.stripe_connected, u.email AS admin_email
     FROM network_applications na
     JOIN orgs o ON o.id = na.org_id
     LEFT JOIN users u ON u.org_id = na.org_id AND u.role = 'admin'
     WHERE na.status = ? ORDER BY na.created_at ASC LIMIT 100`, [status]);
  res.json(rows);
}));

app.post("/admin/network/applications/:id/decide", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const action = String(req.body?.action || "");
  const reason = String(req.body?.reason || "").slice(0, 500);
  if (!["approve", "hold", "reject"].includes(action)) return res.status(400).json({ error: "action must be approve | hold | reject" });
  const [appRow] = await query(`SELECT * FROM network_applications WHERE id = ?`, [req.params.id]);
  if (!appRow) return res.status(404).json({ error: "not_found" });
  if (action === "approve") {
    // The gate holds even against the approver: EIN verified-and-ok AND
    // Stripe onboarding ACTUALLY complete, or the approve is refused. The EIN
    // is re-checked LIVE (the registry refreshes monthly — the signup-time
    // snapshot is display evidence, never the gate). BUILD-58 (BUILD-57 W-1):
    // Stripe is re-checked LIVE too — `stripe_connected` is set at LINK
    // creation, before any onboarding happens, so the gate now asks Stripe
    // for charges_enabled instead of trusting our own flag. Unreachable
    // Stripe = refuse (an approval must verify; the human retries).
    const liveEin = await einLookup(appRow.ein);
    const [org] = await query(`SELECT stripe_account_id, stripe_connected FROM orgs WHERE id = ?`, [appRow.org_id]);
    const stripeChk = await stripeChargesEnabled(org?.stripe_account_id);
    const gate = {
      einFound: liveEin.found === true && (liveEin.status || "ok") === "ok",
      stripe: stripeChk.ok,
      stripeReason: stripeChk.reason,
      notDispute: appRow.status !== "dispute" || !!req.body?.resolveDispute,
    };
    if (!gate.einFound || !gate.stripe || !gate.notDispute) {
      // A refused approval is a decision too — log it (§3.2 "log every decision").
      const refused = (typeof appRow.decisions === "string" ? JSON.parse(appRow.decisions || "[]") : (appRow.decisions || []));
      refused.push({ at: new Date().toISOString(), by: req.user.userId, action: "approve_refused", gate });
      await run(`UPDATE network_applications SET decisions = ?, updated_at = NOW() WHERE id = ?`, [JSON.stringify(refused), req.params.id]);
      return res.status(400).json({ error: "gate_unmet", gate, message: "EIN verification, Stripe onboarding, and dispute resolution must all pass before approval." });
    }
    // Refresh the stored evidence with the live result the approval relied on.
    await run(`UPDATE network_applications SET ein_result = ? WHERE id = ?`,
      [JSON.stringify({ ...liveEin, checkedAt: new Date().toISOString() }), req.params.id]);
  }
  const newStatus = action === "approve" ? "approved" : action === "hold" ? "held" : "rejected";
  const decisions = (typeof appRow.decisions === "string" ? JSON.parse(appRow.decisions || "[]") : (appRow.decisions || []));
  decisions.push({ at: new Date().toISOString(), by: req.user.userId, action, reason: reason || null });
  await run(`UPDATE network_applications SET status = ?, decisions = ?, updated_at = NOW() WHERE id = ?`,
    [newStatus, JSON.stringify(decisions), req.params.id]);
  if (action === "approve") {
    await run(
      `UPDATE portal_settings SET enabled = true, network_listed = true, updated_at = NOW() WHERE org_id = ?`, [appRow.org_id]);
    linkOrgJoinsNetwork(appRow.org_id).catch(e => console.error("[network] join-link job:", e.message));
  } else {
    await run(`UPDATE portal_settings SET enabled = false, network_listed = false, updated_at = NOW() WHERE org_id = ?`, [appRow.org_id]);
  }
  res.json({ ok: true, status: newStatus });
}));
app.post("/admin/network/run-gate-sweep", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  res.json(await processNetworkGate());
}));
}

// The order they mount in: each after the ones it reads.
const BEFORE = [
  "../server/billing/signIn",
  "../server/billing/plans",
  "../server/billing/orders",
  "../server/billing/lostAndFound",
];
function mountAll(ctx) {
  const shared = Object.assign({}, ctx);
  for (const m of BEFORE) Object.assign(shared, require(m).mount(shared));
  mount(shared);
}

module.exports = {
  routers, mount: mountAll,
};
