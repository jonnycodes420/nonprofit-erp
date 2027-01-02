// server/billing/adminOrgs.js · the super admin's orgs: the list, one org, its kind, trial, price, mail
// switches, sample data and its deletion.
//
// SPLIT-7: moved VERBATIM from routes/billing.js. Nothing in it changed.
//
// routes/billing.js mounts it: its router sits inside routes/billing.js's r1, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/billing.js") (scripts/lib/readSource.js).
const express = require("express");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
// FIX-4 5 — the price→plan lookup, so the reconcile below names the plan the
// live subscription is actually on rather than trusting a stale column.
const { planFromSubscription } = require("./billingPlans");
const ORG_KIND = require("../orgs/orgKind");
const ORG = require("../orgs/billingOrg");
// FIX-162: what stops a permanent delete, and the delete. scripts/ci/admin-clean.js reads the same file.
const { deleteBlockers, lockAndReadBlockers, removeOrg } = require("../core/removeOrg");
const { withTransaction, queryTx } = require("../db/query");

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  billingCustomerColumn, billingStripe, displayNameCase, handleBillingConfigError, orgMailGateCache,
  orgSendingIdentity, PRICING, query, requireAuth, requireSuperAdmin, resend, run, sampleDataMod, signedByOrg, wrap,
} = ctx;
let app = routers.r1;
function clearOrgMailGate(orgId) {
  if (orgId) orgMailGateCache.delete(orgId); else orgMailGateCache.clear();
}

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

  // FIX-175: that one may have ended since, and an ended subscription is not one to put back.
  if (subId) {
    const was = await ORG.subscriptionNow(billingStripe, { stripe_subscription_id: subId });
    if (was.state === "unread") return res.status(503).json({ error: "stripe_unreachable", message: ORG.UNREAD });
    if (was.state !== "running") { subId = null; found = ""; }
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
  const periodEnd = require("./stripeDates").periodEndOf(sub);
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
// `read` is the pool, or the delete's own transaction (FIX-162).
async function orgKindFacts(read = query) {
  const [users, payments, realDonors, signed] = await Promise.all([
    read("SELECT org_id, email FROM users WHERE deactivated_at IS NULL", []),
    read("SELECT org_id, COUNT(*) AS c, COALESCE(SUM(amount_paid_cents),0) AS cents FROM platform_payments GROUP BY org_id", []),
    read("SELECT org_id, COUNT(*) AS c FROM donors WHERE deleted_at IS NULL AND COALESCE(is_sample,false) = false GROUP BY org_id", []),
    signedByOrg(read),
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
    signed: signed.get(orgId) || 0,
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
  // FIX-203: the sleep is written down with it, and what was missed is read as a job (server/orgs/comeBack.js).
  const [me] = await query("SELECT name FROM users WHERE id=?", [req.user.userId]);
  const r = await require("../orgs/comeBack").restore(req.params.id, { id: req.user.userId, name: me ? me.name : null });
  if (!r.changes) return res.status(404).json({ error: "Org not found" });
  // FIX-195: its mailboxes slept. If this fails it is still brought back, and the five-minute job reads them.
  await require("../core/mailboxDoors").wake({ query }, req.params.id).catch(e => console.error("[mailbox] waking after a restore:", e.message));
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
    `SELECT id, name, subscription_status, trial_ends_at, stripe_subscription_id, ${billingCustomerColumn()} AS customer FROM orgs WHERE id=?`, [req.params.id]);
  if (!before) return res.status(404).json({ error: "Org not found" });
  const trialRunning = before.subscription_status === "trialing"
    && before.trial_ends_at && new Date(before.trial_ends_at).getTime() > Date.now();
  let status = (plan === "trial" || trialRunning) ? "trialing" : "active";

  // FIX-175: with a subscription on file, the status is never this button's to say. Stripe is asked, and only read.
  // FIX-214: asked by the organization's own id too, because one can run with no Stripe customer on file, and Next charges
  // says to come here. With nothing on file at all a plan can still be granted while Stripe is away.
  const held = await ORG.runningFor(billingStripe, before, before.customer), onFile = !!(before.customer || before.stripe_subscription_id);
  if (held.state === "unread" && onFile) return res.status(503).json({ error: "stripe_unreachable", message: ORG.UNREAD });
  // Hers ended, or none is on file, and another runs for the same customer: Steward holds that one from here. Two or more
  // are charging her more than once, and which one to keep isn't Steward's to pick.
  if (held.count > 1) return res.status(409).json({ error: "several_running", message: `Stripe has ${held.count} running subscriptions for ${before.name}, so nothing was changed. Cancel the extra ones in Stripe, then pick the plan again.` });
  if (held.state === "running") status = ORG.standing(held.sub);

  const sets = ["plan=?", "subscription_status=?"], params = [plan, status];
  // It ended: what is granted is a plan with no subscription behind it, so nothing of the old one stays.
  if (held.state === "ended") sets.push("stripe_subscription_id=NULL", "billing_cancel_at=NULL", "billing_failed_cents=NULL", "billing_failed_at=NULL", "billing_next_attempt_at=NULL", "grace_until=NULL");
  if (held.other) {
    const D = require("./stripeDates");
    sets.push("stripe_subscription_id=?", "billing_cancel_at=?", "current_period_end=COALESCE(?, current_period_end)", "trial_ends_at=COALESCE(?, trial_ends_at)", `${billingCustomerColumn()}=COALESCE(?, ${billingCustomerColumn()})`);
    params.push(held.sub.id, D.cancelDayOf(held.sub), D.periodEndOf(held.sub), D.iso(held.sub.trial_end), D.idOf(held.sub.customer));
    if (status !== "past_due") sets.push("billing_failed_cents=NULL", "billing_failed_at=NULL", "billing_next_attempt_at=NULL", "grace_until=NULL");
  }
  // Newly past due here: the same seven days a failed payment gives.
  if (status === "past_due" && before.subscription_status !== "past_due") sets.push("grace_until=NOW() + INTERVAL '7 days'");
  // The founding discount is a COUPON that follows the org across bands
  // (GTM-1b), so it is a flag on the org and not a plan of its own.
  if (foundingPartner !== undefined) { sets.push("founding_partner=?"); params.push(foundingPartner === true); }
  params.push(req.params.id, before.stripe_subscription_id);
  // Only if it is still the subscription Stripe was asked about: she may have finished a Checkout in between.
  const done = await run(`UPDATE orgs SET ${sets.join(", ")} WHERE id=? AND stripe_subscription_id IS NOT DISTINCT FROM ?`, params);
  if (!done.changes) return res.status(409).json({ error: "changed_meanwhile", message: `${before.name}'s subscription changed a moment ago, so nothing was changed here. Reload and try again.` });
  if (held.state === "ended" && req.audit) req.audit.summary(`Plan set to ${plan} for ${before.name}. Its ended Stripe subscription, ${before.stripe_subscription_id}, was taken off.`);
  if (held.other && req.audit) req.audit.summary(`Plan set to ${plan} for ${before.name}. Stripe's running subscription, ${held.sub.id}, is on file${before.stripe_subscription_id ? ` in place of ${before.stripe_subscription_id}, which ended` : ""}.`);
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
const mailPolicy = require("../mail/mailPolicy");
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
    emailTypes: await require("../../routes/mailTypes").adminTypes(org.id).catch(() => null),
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
    const starts = turningOn.includes("donor") ? (await require("../../routes/mailTypes").adminTypes(org.id).catch(() => null)) : null;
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
    html: `<p style="font-family:'Jost',Helvetica,Arial,sans-serif">This is a test of how ${displayNameCase(info.name)}'s mail leaves Steward. It went only to you.</p><p>${info.domain.sentence}</p>`,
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
// A provisioned org holds invented people under a real organisation's name.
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
  // A Stripe subscription, a paid invoice, one real donor or a Stripe account it ever
  // connected means archive, never delete. And it asks twice: the second time is the org's own name.
  const refuse = blockers => res.status(409).json({ error: "delete_refused", blockers,
    message: ["Steward will not delete", String(orgs[0].name), "because", blockers.join(" and ") + ".", "Archive it instead; that hides it and can be undone."].join(" ") });
  const blockers = deleteBlockers(orgs[0], (await orgKindFacts())(orgId));
  if (blockers.length) return refuse(blockers);
  if (String(confirmName || "").trim() !== String(orgs[0].name || "").trim()) {
    return res.status(400).json({ error: "confirm_name_required",
      message: `Type the org's name, ${orgs[0].name}, to delete it permanently.` });
  }
  // FIX-162: EVERYTHING OR NOTHING. One transaction, with what stops it read again inside, the org's row held.
  let stopped;
  try {
    stopped = await withTransaction(async client => {
      const reasons = await lockAndReadBlockers(client, orgId,
        async c => (await orgKindFacts((text, params) => queryTx(c, text, params)))(orgId));
      if (reasons && !reasons.length) await removeOrg(client, orgId);
      return reasons;
    });
  } catch (e) {
    console.error("[admin] org delete rolled back, nothing was deleted:", orgId, e.message);
    return res.status(409).json({ error: "delete_failed",
      message: ["Steward couldn't delete", String(orgs[0].name) + ",", "so nothing was deleted. Archive it instead; that hides it and can be undone."].join(" ") });
  }
  if (!stopped) return res.status(404).json({ error: "Org not found" });
  if (stopped.length) return refuse(stopped);
  res.json({ deleted: true });
}));
return { orgKindFacts, withKind };
}

module.exports = {
  routers, mount,
};
