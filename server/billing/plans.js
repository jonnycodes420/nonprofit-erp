// server/billing/plans.js · an org's plan: Settings → Billing's status and invoices, checkout, the
// portal, record bands, public prices and the agreement, and a cancel.
//
// SPLIT-7: moved VERBATIM from routes/billing.js. Nothing in it changed.
//
// routes/billing.js mounts it: its routers sit inside routes/billing.js's r0 and routes/billing.js's r1, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/billing.js") (scripts/lib/readSource.js).
const express = require("express");

const routers = {
  r0: express.Router(),
  r1: express.Router(),
};

function mount(ctx) {
const {
  applyAgreedBandMoves, billingConfigError, billingCustomerColumn, billingStripe, billingStripeMode,
  checkRecordBand, closePlan, crypto, customerAgreement, displayNameCase, effectivePlanLimits,
  firstChargeSentence, formatChargeDate, getOrgAccessState, orgPlanTier, orgTzName, otherBillingMode,
  PLAN_LIMITS, PLAN_PRICE_ENV, PRICING, processTrialReminders, publicAppUrl, query, RECOVERY_SECRET,
  requireAdmin, requireAuth, requireSuperAdmin, run, wrap,
} = ctx;
let app = routers.r0;
require("./invoices").mount(app, ctx);   // HONEST-2 item 3: Settings → Billing's invoices

// What /billing/status reports. Reads the stored value; never blocks the page
// on Stripe. Null is an honest answer — the UI says "your card on file".
function billingCardLast4(org) {
  return org && org.billing_card_last4 ? String(org.billing_card_last4) : null;
}

// Returns the org's billing customer id for the current Stripe MODE, creating
// and persisting one on the fly if missing (e.g. legacy /auth/register orgs, a
// silently-failed signup creation, or the first checkout after switching the
// billing key to a new mode). Self-heals: if the stored id belongs to the other
// mode or was deleted, Stripe rejects it with `resource_missing` and we mint a
// fresh customer in the current mode. Returns null only if the org doesn't exist.
async function ensureStripeCustomer(orgId, email) {
  const col = billingCustomerColumn();
  const orgs = await query(`SELECT name, ${col} AS customer_id FROM orgs WHERE id=?`, [orgId]);
  if (!orgs.length) return null;

  let stored = orgs[0].customer_id;
  if (stored) {
    try {
      const existing = await billingStripe.customers.retrieve(stored);
      if (!existing.deleted) return stored;   // deleted:true → fall through, re-create
    } catch (err) {
      // Cross-mode reuse ("a similar object exists in live mode…") and deleted
      // customers both surface as resource_missing — re-create for this mode.
      if (err && (err.code === "resource_missing" || err.statusCode === 404)) stored = null;
      else throw err;
    }
  }

  const customer = await billingStripe.customers.create(require("../../shared/billing/invoiceFooter").withFooter({ email, name: orgs[0].name, metadata: { orgId } }));   // PAYCHECK-1
  await run(`UPDATE orgs SET ${col}=? WHERE id=?`, [customer.id, orgId]);
  return customer.id;
}

// "Nov 6", in the org's zone. A malformed zone falls back, never throws.
function shortChargeDate(at, tz) {
  const opts = { month: "short", day: "numeric" };
  try { return new Date(at).toLocaleDateString("en-US", { ...opts, timeZone: tz || "America/New_York" }); }
  catch { return new Date(at).toLocaleDateString("en-US", { ...opts, timeZone: "America/New_York" }); }
}
app = routers.r1;

app.get("/billing/status", requireAuth, wrap(async (req, res) => {
  const orgs = await query(`SELECT plan, subscription_status, trial_ends_at, signed_at, stripe_customer_id, stripe_customer_id_test, stripe_subscription_id, grace_until, current_period_end, billing_card_brand, billing_card_last4,
      setup_fee_cents, setup_fee_paid_at, custom_price_cents, custom_price_ends_on, custom_price_note,
      tier_notice_band, tier_notice_effective_at, tier_notice_count, tier_notice_agreed_at, band_down_to, band_down_requested_at
      FROM orgs WHERE id=?`, [req.user.orgId]);
  if (!orgs.length) return res.status(404).json({ error: "Org not found" });
  const org = orgs[0];
  const plan = org.plan || "trial";
  const trialEndsAt = org.trial_ends_at ? new Date(org.trial_ends_at) : null;
  const trialDaysLeft = trialEndsAt ? Math.max(0, Math.ceil((trialEndsAt - Date.now()) / 86400000)) : null;
  const isTrial = (org.subscription_status || "trialing") === "trialing";
  const trialCanceledNow = ["canceled", "cancelled"].includes(org.subscription_status || "")
    && !!trialEndsAt && trialEndsAt.getTime() > Date.now();
  // BUILD-90 90b — Settings shows THE SAME DATE the reminder email shows and
  // the same one Checkout showed, because all three build the sentence from
  // this one field through closeLink.js. No phone call required to cancel:
  // the button beside it posts to /billing/cancel.
  const tz = await orgTzName(req.user.orgId);
  // PRICING-2 · THE ONE PRICE: shared/pricing.js priceFor, from the one record
  // count (shared/numbers/records.js) and the terms Jonathan set on /ops.
  const priced = await require("../admin/priceTerms").priceOfOrg(query, req.user.orgId);
  const price = priced.price, records = priced.records;
  const chargeUsd = price.chargeUsd;
  // BILL-1: the charge ahead, from the one function /admin and Stripe are checked against (nextCharges.js).
  const NC = require("./nextCharges");
  const side = await NC.stewardNext(query, req.user.orgId);
  const firstUsd = side && side.state === "scheduled" && side.recurringCents != null ? side.recurringCents / 100 : chargeUsd;
  const firstChargeSentenceText = isTrial && trialEndsAt && chargeUsd != null && price.source !== "free_until" && !(side && side.payBy)   // PAYCHECK-1: the charge line says it
    ? firstChargeSentence({ monthlyUsd: firstUsd, firstChargeAt: trialEndsAt, tz, priceWords: price.source === "order" && price.interval === "yearly" ? price.priceWords : null, setupUsd: price.source === "order" ? price.setupUsd : null })
    : null;

  const [[seatRow], [recordRow]] = await Promise.all([
    query("SELECT COUNT(*) AS c FROM users WHERE org_id=?", [req.user.orgId]),
    query("SELECT COUNT(*) AS c FROM donors WHERE org_id=? AND deleted_at IS NULL", [req.user.orgId]),
  ]);
  // What Billing says: the band, the record count and its sentence, monthly
  // or annual, the price, the setup fee, and how far the org is from the next
  // band. Over 10,000 records: "Your plan is set with Jonathan."
  const interval = price.interval;
  const nextBand = price.nextBand ? (PRICING.bandById(price.nextBand) || PRICING.QUOTE) : null;
  const noticeBand = org.tier_notice_band ? (PRICING.bandById(org.tier_notice_band) || PRICING.QUOTE) : null;
  // ORDER-3: Current Plan and Band from one function (shared/pricing.js planLine): on a signed order the
  // plan is the order's, with no band line and no band move.
  const line = PRICING.planLine({ plan, price });
  const pricing1 = {
    planLine: line,
    records,
    recordSentence: PRICING.RECORD_SENTENCE,
    band: price.band ? { id: price.band, label: price.bandLabel, quote: price.quote } : null,
    countBand: price.band ? { id: price.band, label: price.bandLabel } : null,
    interval,
    intervalLabel: PRICING.INTERVALS[interval],
    priceSource: price.source,
    priceUsd: price.chargeUsd,
    // ORDER-2: a yearly signed order's pair, "$1,788 a year ($149/mo)", and the order it comes from.
    priceWords: price.source === "order" && price.interval === "yearly" ? price.priceWords : null, orderNumber: price.orderNumber || null,
    monthlyPriceUsd: price.monthlyUsd,
    annualPriceUsd: price.annualUsd,
    quoteLine: price.quote ? PRICING.QUOTE.line : null,
    freeUntil: price.freeUntil,
    toNextBand: price.toNextBand,
    // HONEST-7 item 2: the band she is in and the next one, said as rungs of one ladder (shared/pricing.js ladderWords).
    bandLine: price.band ? PRICING.ladderWords(PRICING.bandById(price.band) || PRICING.QUOTE) : null,
    nextBand: nextBand ? { id: nextBand.id, label: nextBand.label,
      monthlyUsd: nextBand.monthlyUsd != null ? nextBand.monthlyUsd : null,
      ladder: PRICING.ladderWords(nextBand),
      sentence: `${Number(price.toNextBand).toLocaleString("en-US")} more ${price.toNextBand === 1 ? "record" : "records"} would move you up to the next band. ${PRICING.ladderWords(nextBand)}.` } : null,
    nextChargeAt: isTrial ? org.trial_ends_at : org.current_period_end,
    setupFee: {
      paid: !!org.setup_fee_paid_at, paidAt: org.setup_fee_paid_at, waived: price.setupWaived,
      // A fee not yet paid is shown only before the plan starts (the trial); an org already
      // running was never charged one and won't be (PRICING-2 walk).
      usd: org.setup_fee_cents != null ? org.setup_fee_cents / 100 : (isTrial ? price.setupUsd : null),
    },
    // A price agreed before PRICING-2 (orgs.custom_price_cents), with the day it ends.
    customPrice: org.custom_price_cents != null
      ? { usd: org.custom_price_cents / 100, endsOn: require("../../shared/numbers/orgTime").civilOf(org.custom_price_ends_on), note: org.custom_price_note || null } : null,
    notice: noticeBand ? {
      band: noticeBand.id, label: noticeBand.label,
      monthlyUsd: noticeBand.monthlyUsd != null ? noticeBand.monthlyUsd : null,
      effectiveAt: org.tier_notice_effective_at, count: org.tier_notice_count,
    } : null,
    downTo: null,
    canMoveDown: false,
  };

  // HONEST-7 item 2 (fleet: Billing said "Nothing billed" while the org's signed order charged $3,990 on Dec 15): before
  // the first charge, one line says so, with the date and the amount. The order's own first charge when a live order
  // (signed, not withdrawn) has one ahead; the trial's end and its price otherwise; and when neither, that none is set.
  // BILL-1: the line, the date beside it and /admin's Next charges are one function (nextCharges.js), so Billing can't
  // name an amount or a day Stripe won't use. It also says when a charge was paid, failed or won't come.
  let chargeLine = NC.chargeLine(side);
  if (!chargeLine && !org.stripe_subscription_id) {
    const fmt = at => formatChargeDate(at, tz);
    const dollars = require("../../shared/numbers/orderFigures").usd;
    const setupDue = !org.setup_fee_paid_at && !price.setupWaived && pricing1.setupFee.usd != null ? Math.round(pricing1.setupFee.usd * 100) : 0;
    chargeLine = isTrial && trialEndsAt && trialEndsAt.getTime() > Date.now() && chargeUsd != null && price.source !== "free_until"
      ? `Nothing charged yet. First charge ${fmt(trialEndsAt)}: ${dollars(Math.round(chargeUsd * 100) + setupDue)}${setupDue ? ", the setup fee included" : ""}.`
      : "Nothing charged yet, and no charge is set.";
  }
  if (side && side.state !== "none") pricing1.nextChargeAt = side.state === "canceling" ? null : side.at;
  pricing1.nextChargeDay = pricing1.nextChargeAt ? formatChargeDate(pricing1.nextChargeAt, tz) : null;   // her day, not her browser's
  pricing1.trialEndsDay = trialEndsAt ? formatChargeDate(trialEndsAt, tz) : null;

  res.json({
    plan,
    ...pricing1,
    chargeLine,
    payBy: side ? side.payBy : null,   // PAYCHECK-1: "check" when she pays by mailed check
    subscriptionStatus: org.subscription_status || "trialing",
    trialEndsAt: org.trial_ends_at,
    trialDaysLeft,
    graceUntil: org.grace_until,
    currentPeriodEnd: org.current_period_end,
    accessState: getOrgAccessState(org),
    limits: effectivePlanLimits(org),
    planLimits: PLAN_LIMITS[plan] || PLAN_LIMITS.core,
    planTier: orgPlanTier(org),
    usage: { seats: Number(seatRow?.c) || 0, records: Number(recordRow?.c) || 0 },
    isTrial,
    // Whether there's a REAL Stripe subscription behind the plan. A plan set by a
    // manual/super-admin grant (e.g. flagged Team) has no stripe_subscription_id →
    // the Customer Portal would open EMPTY. The UI uses this to explain that
    // in-app instead of sending the admin to a blank portal (BUILD-31 Part 1).
    hasSubscription: !!org.stripe_subscription_id,
    // BUILD-90 90b — the date, the amount, and whether cancelling costs nothing.
    signedAt: org.signed_at,
    monthlyUsd: chargeUsd,
    firstChargeAt: isTrial ? org.trial_ends_at : null,
    firstChargeSentence: firstChargeSentenceText,
    // Before the first charge, cancelling means paying nothing. After it, the
    // subscription runs to the end of the month already paid for.
    cancelIsFree: isTrial,
    canCancel: !!org.stripe_subscription_id && !["canceled"].includes(org.subscription_status || ""),
    cardLast4: billingCardLast4(org),
    cardBrand: org.billing_card_brand || null,
    // FIX-32: cancelled inside the free thirty days. The org keeps everything
    // until the trial's own end date and is never charged; the one offer is
    // "Keep Steward", a new Checkout on the same plan ending on the same date.
    trialCanceled: trialCanceledNow,
    trialCanceledSentence: trialCanceledNow
      ? `Your trial ends ${shortChargeDate(trialEndsAt, tz)} and you won't be charged.`
      : null,
  });
}));

// Turn a thrown Stripe error on a billing path into a typed, actionable HTTP
// response instead of a raw 500. Returns true if it handled the error (response
// sent); false if it's not a billing-config error and should bubble up. The UI
// shows a clean admin-facing message; Stripe internals are logged, never sent.
function handleBillingConfigError(err, res, { plan, surface } = {}) {
  const cls = billingConfigError(err);
  if (!cls) return false;
  const mode = billingStripeMode();
  const envName = plan ? PLAN_PRICE_ENV[plan] : null;
  if (cls.type === "mode_mismatch") {
    const other = otherBillingMode(mode);
    // Loud, specific server log naming which mode the key is in vs the price.
    console.error(
      `[billing] MODE MISMATCH on ${surface}: billing key is ${String(mode).toUpperCase()} ` +
      `but ${envName || "the configured price"} is a ${String(other).toUpperCase()} price. ` +
      `Align STRIPE_BILLING_SECRET_KEY and the STRIPE_PRICE_* ids (and the Stripe Customer ` +
      `Portal config) to the SAME mode. Stripe said: ${err && err.message}`
    );
    res.status(400).json({
      error: "plan_mode_mismatch",
      message: "Billing isn't configured correctly, the Stripe key and price IDs are in different modes (test vs live). Ask your Steward admin to align them.",
    });
    return true;
  }
  // A configured price id that doesn't resolve in this mode (typo/deleted) —
  // still a config problem, surfaced as "not configured for this mode", not a 500.
  console.error(
    `[billing] PRICE NOT FOUND on ${surface}: ${envName || "the configured price"} did not resolve ` +
    `under the ${String(mode).toUpperCase()} billing key. Check the id. Stripe said: ${err && err.message}`
  );
  res.status(400).json({
    error: "plan_not_configured",
    message: "Billing isn't configured correctly, a plan's Stripe price ID couldn't be found. Ask your Steward admin to check it.",
  });
  return true;
}

app.post("/billing/create-checkout", requireAuth, requireAdmin, wrap(async (req, res) => {
  let { plan } = req.body;
  // FIX-32: "Keep Steward" after a cancel inside the trial: the plan is the
  // one the org signed up for, read from its close link, never a choice. (A
  // subscription that ended used to rewrite orgs.plan to 'core', so the org
  // row alone cannot be trusted for an org that cancelled before this fix.)
  if (req.body && req.body.keep === true) {
    const [kept] = await query(
      `SELECT o.plan, cl.plan AS link_plan FROM orgs o LEFT JOIN close_links cl ON cl.id = o.close_link_id WHERE o.id=?`,
      [req.user.orgId]);
    plan = (kept && (kept.link_plan || kept.plan)) || plan;
  }
  // Live commercial model (BUILD-24). `founding` is the private $99 founding-
  // partner price — off-menu, super-admin only, never in the public UI. Legacy
  // seed/growth/impact stay mapped so a pre-cutover org can still reactivate on
  // its old price if that env is still set.
  const priceMap = {
    core:     process.env.STRIPE_PRICE_CORE,
    team:     process.env.STRIPE_PRICE_TEAM,
    founding: process.env.STRIPE_PRICE_FOUNDING,
    seed:     process.env.STRIPE_PRICE_SEED,
    growth:   process.env.STRIPE_PRICE_GROWTH,
    impact:   process.env.STRIPE_PRICE_IMPACT,
  };
  // GTM-1a — the six tier prices, monthly and yearly. Built from the
  // catalogue, so the plan the pricing page offers is the plan this route can
  // sell, always. The INTERNAL $1 price is deliberately absent: it is not in
  // TIERS, so it cannot be named here by anyone, super-admin included. The one
  // door to it is POST /admin/orgs/:id/internal-test-price.
  for (const t of PRICING.TIERS) {
    priceMap[`${t.id}_monthly`] = process.env[t.envMonthly];
    priceMap[`${t.id}_yearly`] = process.env[t.envYearly];
  }
  // The GTM-1a t-bands: an org already on one may re-subscribe on it (FIX-32
  // "Keep Steward"), but nobody new picks one; the picker shows only TIERS.
  for (const t of PRICING.LEGACY_TIERS) {
    priceMap[`${t.id}_monthly`] = process.env[t.envMonthly];
    priceMap[`${t.id}_yearly`] = process.env[t.envYearly];
  }
  // Validation ordered BEFORE any Stripe API call so it's testable without keys.
  if (!(plan in priceMap)) return res.status(400).json({ error: "Invalid plan.", message: `Plan must be one of: ${Object.keys(priceMap).join(", ")}.` });
  if (plan === "founding" && !req.user.isSuperAdmin) {
    return res.status(403).json({ error: "founding_forbidden", message: "The founding-partner plan is assigned privately." });
  }
  const priceId = priceMap[plan];
  if (!priceId) return res.status(400).json({ error: "plan_not_configured", message: `No Stripe price is configured for the ${plan} plan yet.` });

  if (!billingStripe) return res.status(503).json({ error: "Stripe not configured" });
  try {
    const customerId = await ensureStripeCustomer(req.user.orgId, req.user.email);
    if (!customerId) return res.status(404).json({ error: "Org not found" });

    // BUILD-50 item 1: the Stripe subscription's trial_end MUST match what the app
    // shows. An org that picks a plan while still inside the free period (through
    // 2026-12-31) must not be charged until that free period ends, or an eager
    // early checkout would silently break the public "Free through Dec 31, 2026"
    // promise. So carry the org's app-level trial_ends_at onto the subscription as
    // Stripe's trial_end. (This sets a trial on the SUBSCRIPTION only — it does
    // NOT change any Stripe product or price object, so it's a code change, not a
    // money-configuration change.) If the trial is already past, bill immediately.
    const orgRows = await query("SELECT trial_ends_at FROM orgs WHERE id=?", [req.user.orgId]);
    const trialEndsAtMs = orgRows[0] && orgRows[0].trial_ends_at ? new Date(orgRows[0].trial_ends_at).getTime() : null;
    const trialEndSec = trialEndsAtMs ? Math.floor(trialEndsAtMs / 1000) : null;
    const subData = { metadata: { orgId: req.user.orgId, plan } };
    // Stripe requires trial_end strictly in the future; guard with a small margin.
    if (trialEndSec && trialEndSec > Math.floor(Date.now() / 1000) + 60) subData.trial_end = trialEndSec;

    // GTM-1b 4 — A FOUNDING ORG KEEPS ITS $50 OFF, WHICHEVER BAND IT MOVES
    // TO. The discount is a coupon rather than a price precisely so it
    // survives this moment: an org that outgrows the first band would
    // otherwise lose the thing it was promised on the day it grew.
    const [orgForDiscount] = await query("SELECT founding_partner, plan, setup_fee_paid_at, custom_price_cents FROM orgs WHERE id=?", [req.user.orgId]);
    const isFounding = !!(orgForDiscount && (orgForDiscount.founding_partner || orgForDiscount.plan === "founding"));

    // PRICING-1: the one-time setup fee, once per org. An org that already
    // paid it (or is on a custom price) never sees it again.
    const tierPicked = PRICING.tierById(String(plan).split("_")[0]);
    const setupPriceId = tierPicked && process.env[tierPicked.envSetup];
    const addSetup = !!(setupPriceId && orgForDiscount && !orgForDiscount.setup_fee_paid_at && orgForDiscount.custom_price_cents == null);
    const sessionParams = {
      mode: "subscription",
      line_items: [{ price: priceId, quantity: 1 }, ...(addSetup ? [{ price: setupPriceId, quantity: 1 }] : [])],
      success_url: publicAppUrl() + "/dashboard?subscribed=true",
      cancel_url:  publicAppUrl() + "/pricing",
      metadata: { orgId: req.user.orgId, plan, ...(isFounding ? { foundingDiscount: "1" } : {}), ...(addSetup ? { setupFeeUsd: String(tierPicked.setupUsd) } : {}) },
      subscription_data: subData,
      customer: customerId,
      ...(isFounding ? { discounts: [{ coupon: PRICING.FOUNDING_COUPON.couponId }] } : {}),
    };
    if (isFounding) console.log(`[billing] ${req.user.orgId} is a founding partner — applying coupon ${PRICING.FOUNDING_COUPON.couponId} to ${plan}`);

    const session = await billingStripe.checkout.sessions.create(sessionParams);
    res.json({ url: session.url });
  } catch (err) {
    // A test-key + live-price (or vice-versa) mismatch must never surface as a
    // raw 500 — return a typed, actionable error instead. Anything else re-throws.
    if (handleBillingConfigError(err, res, { plan, surface: "create-checkout" })) return;
    throw err;
  }
}));

app.post("/billing/create-portal", requireAuth, requireAdmin, wrap(async (req, res) => {
  if (!billingStripe) return res.status(503).json({ error: "Stripe not configured" });
  try {
    const customerId = await ensureStripeCustomer(req.user.orgId, req.user.email);
    if (!customerId) return res.status(404).json({ error: "Org not found" });
    const session = await billingStripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: publicAppUrl() + "/dashboard",
    });
    res.json({ url: session.url });
  } catch (err) {
    // The Customer Portal must be configured in the SAME Stripe mode as the key;
    // a mode mismatch or an unconfigured portal comes back as a config error, not a 500.
    if (handleBillingConfigError(err, res, { surface: "create-portal" })) return;
    // Stripe throws a distinct invalid_request when the portal itself isn't set
    // up for this mode ("No configuration provided…"). Surface it cleanly too.
    const msg = String((err && err.message) || "");
    if (/portal|configuration/i.test(msg) && (err.type === "StripeInvalidRequestError" || err.statusCode === 400)) {
      console.error(`[billing] Customer Portal not configured for the ${String(billingStripeMode()).toUpperCase()} mode: ${msg}`);
      return res.status(400).json({
        error: "portal_not_configured",
        message: "The billing portal isn't set up yet, ask your Steward admin to configure the Stripe Customer Portal.",
      });
    }
    throw err;
  }
}));

// ── GTM-1b 1 · WHAT THE PRODUCT SAYS ABOUT YOUR BAND ──────────────────────
// One read, for the banner and for Settings → Billing. It does NOT recount on
// every call: the count is taken after an import (the thing that changes it)
// and stored with the notice, so opening a page cannot be an expensive scan
// of every gift in the org. `recount=1` takes a fresh one on purpose, for the
// admin who has just deleted a pile of records and wants the answer now.
app.get("/billing/donor-band", requireAuth, wrap(async (req, res) => {
  const [org] = await query(
    `SELECT id, plan, tier_notice_band, tier_notice_at, tier_notice_effective_at,
            tier_notice_count, tier_notice_dismissed_at, tier_notice_agreed_at
       FROM orgs WHERE id=?`, [req.user.orgId]);
  if (!org) return res.status(404).json({ error: "org_not_found" });

  if (req.query.recount === "1") {
    // TEST_MODE may pin the clock (`at`), so a suite can measure two months
    // running without waiting for them. Nothing else may.
    const at = process.env.TEST_MODE === "1" && req.query.at ? Date.parse(String(req.query.at)) : NaN;
    const fresh = await checkRecordBand(req.user.orgId, { ...(Number.isFinite(at) ? { now: at } : {}) });
    return res.json({ ...fresh, sentence: PRICING.RECORD_SENTENCE, recounted: true });
  }

  const band = PRICING.tierById(String(org.plan || "").split("_")[0]);
  const next = org.tier_notice_band ? PRICING.tierById(org.tier_notice_band) : null;
  res.json({
    plan: org.plan,
    // FIX-4 6 — the plan has a NAME, and the donor count goes under it.
    planName: PRICING.planDisplayName(org.plan),
    band: band ? { id: band.id, name: band.name, label: band.band, maxRecords: band.maxRecords } : null,
    sentence: PRICING.RECORD_SENTENCE,
    notice: org.tier_notice_band ? {
      nextBand: org.tier_notice_band,
      nextBandName: next ? next.name : PRICING.TALK_TO_US.name,
      nextBandLabel: next ? next.band : PRICING.TALK_TO_US.band,
      nextMonthlyUsd: next ? next.monthlyUsd : null,
      nextYearlyUsd: next ? next.yearlyUsd : null,
      count: org.tier_notice_count,
      noticedAt: org.tier_notice_at,
      effectiveAt: org.tier_notice_effective_at,
      dismissedAt: org.tier_notice_dismissed_at,
      agreedAt: org.tier_notice_agreed_at,
    } : null,
  });
}));

// PRICING-2: a band change applies at the org's next renewal, never mid-cycle,
// and needs no yes (Jonathan, 29 Nov 2026). These two answer so an old page
// that still posts here is told plainly; they change nothing.
const BAND_AT_RENEWAL = { error: "band_at_renewal", message: "A band change applies at your next renewal on its own. Nothing to agree to, and nothing changed." };
app.post("/billing/band/agree", requireAuth, requireAdmin, wrap(async (req, res) => { res.status(410).json(BAND_AT_RENEWAL); }));

// TEST_MODE only: run the daily band moves now, at a pinned instant, for the
// caller's own org, so a suite can prove a price moves only with a yes.
app.post("/billing/band/apply-now", requireAuth, requireAdmin, wrap(async (req, res) => {
  if (process.env.TEST_MODE !== "1") return res.status(404).json({ error: "not_found" });
  const at = Date.parse(String((req.body || {}).at || ""));
  res.json(await applyAgreedBandMoves({ orgId: req.user.orgId, ...(Number.isFinite(at) ? { now: at } : {}) }));
}));

app.post("/billing/band/move-down", requireAuth, requireAdmin, wrap(async (req, res) => { res.status(410).json(BAND_AT_RENEWAL); }));

// Dismissing the banner hides the BANNER. It does not withdraw the notice, it
// does not move the date, and the sentence stays in Settings → Billing — a
// price change somebody has been told about cannot be un-told by closing a
// card. A POST, because it changes state.
app.post("/billing/donor-band/dismiss", requireAuth, requireAdmin, wrap(async (req, res) => {
  await run(`UPDATE orgs SET tier_notice_dismissed_at=NOW() WHERE id=? AND tier_notice_band IS NOT NULL`,
    [req.user.orgId]);
  res.json({ ok: true });
}));

// ── GTM-1a 1-5 · PUBLIC SIGNUP, AND IT IS A CLOSE LINK ────────────────────
//
// Signup was closed in BUILD-87 because the form contradicted the product it
// signed you up for: a price that no longer existed, a self-serve door the
// product had shut, and a promise nothing kept. It reopens here with the
// opposite property — it is the SAME path a close link takes. Same
// `close_links` row, same Stripe Checkout, same thirty days from signing, same
// seven-day reminder, same two-click cancel, same webhook that mints the org.
// There is exactly one way an organisation comes into being, and this is a
// second person allowed to press the button on it.
//
// WHAT THIS ROUTE DOES NOT DO: create anything. No org, no user, no Stripe
// customer. It writes a close_links row and a terms_acceptances row and hands
// back a Checkout URL. Someone who opens the page and never pays has left two
// rows saying so, which is a record of interest, not an organisation.

// The public catalogue. Served rather than baked into the bundle so a price
// can be corrected without a frontend deploy, and so the page and the route
// that takes the money are reading the same list on the same day.
app.get("/public/pricing", wrap(async (req, res) => {
  const agr = customerAgreement.agreement();
  res.json({
    // PRICING-2: every figure from shared/pricing.js; the annual is ten months for twelve.
    tiers: PRICING.TIERS.map(t => ({
      id: t.id, name: t.name, band: t.band, maxRecords: t.maxRecords,
      monthlyUsd: t.monthlyUsd, yearlyUsd: t.yearlyUsd, setupUsd: t.setupUsd,
    })),
    annualMonths: PRICING.ANNUAL_MONTHS,
    talkToUs: PRICING.TALK_TO_US,
    recordSentence: PRICING.RECORD_SENTENCE,
    agreement: { version: agr.version, sha256: agr.sha256, available: !!agr.ok },
  });
}));

// The agreement itself, as markdown, so the signup page renders the exact
// words it is about to record an acceptance of. A GET, and it writes nothing.
app.get("/public/agreement", wrap(async (req, res) => {
  const agr = customerAgreement.agreement();
  if (!agr.ok) return res.status(503).json({ error: agr.error, message: agr.message });
  res.json({ version: agr.version, sha256: agr.sha256, markdown: agr.text });
}));
const LEGACY_CANCEL_LINKS_UNTIL = Date.parse("2026-11-29T00:00:00Z");
function verifyCancelToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = crypto.createHmac("sha256", RECOVERY_SECRET).update("cancel:" + payload).digest("base64url");
  const sigBuf = Buffer.from(sig), expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString());
    // SECURE-1: a link carries its expiry. One sent before expiries existed
    // keeps working until LEGACY_CANCEL_LINKS_UNTIL (30 days after the change
    // shipped, as long as a new one lasts), then it is refused like any other.
    const exp = Number(decoded.exp);
    if (Number.isFinite(exp) ? Date.now() > exp : Date.now() > LEGACY_CANCEL_LINKS_UNTIL) return null;
    return decoded.cancelOrgId ? decoded.cancelOrgId : null;
  } catch { return null; }
}

// THE CANCEL, both halves of it:
//   • BEFORE the first charge — cancel the subscription outright. Zero charges,
//     ever. This is the promise the Checkout page made, kept.
//   • AFTER a charge — cancel at period end. She keeps what she paid for until
//     the month she paid for runs out, and is never charged again.
// Returns { ok, when: "now" | "period_end", periodEnd, alreadyCanceled }.
async function cancelOrgSubscription(orgId) {
  const rows = await query(
    "SELECT id, subscription_status, stripe_subscription_id, trial_ends_at, current_period_end FROM orgs WHERE id=?", [orgId]);
  if (!rows.length) return { ok: false, error: "org_not_found" };
  const org = rows[0];
  if ((org.subscription_status || "") === "canceled") {
    return { ok: true, when: "period_end", alreadyCanceled: true, periodEnd: org.current_period_end };
  }
  const isTrial = (org.subscription_status || "trialing") === "trialing";
  if (!org.stripe_subscription_id) {
    // No Stripe subscription behind the plan (a manual grant, or a trial that
    // never went through Checkout). There is nothing to charge and nothing to
    // call Stripe about — end it locally and say so plainly.
    await run("UPDATE orgs SET subscription_status='canceled', grace_until=NOW() + INTERVAL '3 days' WHERE id=?", [orgId]);
    return { ok: true, when: "now", noSubscription: true };
  }
  if (!billingStripe) return { ok: false, error: "stripe_not_configured" };
  try {
    if (isTrial) {
      await billingStripe.subscriptions.cancel(org.stripe_subscription_id);
      // FIX-32: cancelling inside the free thirty days keeps everything open
      // until the trial's own end date; the plan is left as chosen so "Keep
      // Steward" can restore it.
      await run(`UPDATE orgs SET subscription_status='canceled',
                   grace_until=CASE WHEN trial_ends_at > NOW() THEN trial_ends_at ELSE NOW() + INTERVAL '3 days' END
                 WHERE id=?`, [orgId]);
      console.log(`[billing] ${orgId} cancelled during trial — no charge was ever made`);
      return { ok: true, when: "now", freeOfCharge: true };
    }
    const sub = await billingStripe.subscriptions.update(org.stripe_subscription_id, { cancel_at_period_end: true });
    const periodEnd = require("./stripeDates").periodEndOf(sub) || org.current_period_end;
    await run("UPDATE orgs SET current_period_end=COALESCE(?, current_period_end), billing_cancel_at=? WHERE id=?", [periodEnd, periodEnd, orgId]);
    console.log(`[billing] ${orgId} set to cancel at period end ${periodEnd}`);
    return { ok: true, when: "period_end", periodEnd };
  } catch (e) {
    console.error("[billing] cancel failed for", orgId, e.message);
    return { ok: false, error: "stripe_error", message: e.message };
  }
}

// POST /billing/cancel — the button in Settings → Billing. No phone call.
app.post("/billing/cancel", requireAuth, requireAdmin, wrap(async (req, res) => {
  const out = await cancelOrgSubscription(req.user.orgId);
  if (!out.ok) {
    const code = out.error === "org_not_found" ? 404 : out.error === "stripe_not_configured" ? 503 : 400;
    return res.status(code).json({ error: out.error, message: out.message || "Could not cancel. Please try again." });
  }
  res.json(out);
}));

// The emailed cancel. A GET renders one button rather than cancelling on load —
// an inbox scanner that prefetches links must not be able to end somebody's
// subscription — and the POST behind it does the work. Same server-rendered,
// no-login shape as /unsubscribe.
function cancelPageHtml({ state, orgName, sentence, token, periodEnd }) {
  const shell = inner => require("../shared/staffType").withFaces(`<!DOCTYPE html><html><head><meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/><title>Steward</title></head>
<body style="margin:0;background:#f0ede6;font-family:'Jost',Helvetica,Arial,sans-serif;">
<div style="max-width:520px;margin:0 auto;padding:56px 20px;">
  <div style="text-align:center;margin-bottom:24px;font-family:'Besley',Georgia,serif;font-size:24px;font-weight:700;color:#0f1a12;letter-spacing:-0.02em;">Steward</div>
  <div style="background:#fff;border-radius:16px;padding:36px 32px;box-shadow:0 2px 20px rgba(15,26,18,0.08);">${inner}</div>
</div></body></html>`);
  if (state === "invalid") {
    return shell(`<h1 style="font-family:'Besley',Georgia,serif;margin:0 0 10px;font-size:22px;color:#0f1a12;">This link is no longer valid</h1>
      <p style="margin:0;font-size:15px;color:#5A554F;line-height:1.6;">Cancel from Settings &rarr; Billing inside Steward, or reply to the email and we will take care of it.</p>`);
  }
  if (state === "done_now") {
    return shell(`<h1 style="font-family:'Besley',Georgia,serif;margin:0 0 10px;font-size:22px;color:#0f1a12;">Cancelled. You were never charged.</h1>
      <p style="margin:0;font-size:15px;color:#5A554F;line-height:1.6;">${orgName ? displayNameCase(orgName) + "&rsquo;s" : "Your"} subscription has ended before its first charge, so nothing was billed and nothing will be. Your data is still here if you change your mind.</p>`);
  }
  if (state === "done_period_end") {
    return shell(`<h1 style="font-family:'Besley',Georgia,serif;margin:0 0 10px;font-size:22px;color:#0f1a12;">Cancelled</h1>
      <p style="margin:0;font-size:15px;color:#5A554F;line-height:1.6;">You will not be charged again. You keep full access until ${periodEnd ? formatChargeDate(periodEnd) : "the end of the month you have paid for"}.</p>`);
  }
  return shell(`<h1 style="font-family:'Besley',Georgia,serif;margin:0 0 10px;font-size:22px;color:#0f1a12;">Cancel your Steward subscription?</h1>
    <p style="margin:0 0 22px;font-size:15px;color:#5A554F;line-height:1.6;">${sentence || ""} Cancel now and you pay nothing.</p>
    <form method="POST" action="/billing/cancel/${token}">
      <button type="submit" style="background:#0D5C3A;border:none;border-radius:10px;padding:13px 26px;color:#fff;font-size:15px;font-weight:700;cursor:pointer;">Cancel my subscription</button>
    </form>
    <p style="margin:18px 0 0;font-size:13px;color:#8a857f;line-height:1.5;">Changed your mind? Close this page, nothing happens unless you press the button.</p>`);
}

app.get("/billing/cancel/:token", wrap(async (req, res) => {
  res.set("Content-Type", "text/html");
  const orgId = verifyCancelToken(req.params.token);
  if (!orgId) return res.status(400).send(cancelPageHtml({ state: "invalid" }));
  const rows = await query("SELECT id, name, plan, subscription_status, trial_ends_at FROM orgs WHERE id=?", [orgId]);
  if (!rows.length) return res.status(400).send(cancelPageHtml({ state: "invalid" }));
  const org = rows[0];
  const plan = closePlan(org.plan);
  const isTrial = (org.subscription_status || "trialing") === "trialing";
  const tz = await orgTzName(orgId);
  const sentence = isTrial && plan && org.trial_ends_at
    ? firstChargeSentence({ monthlyUsd: plan.monthlyUsd, firstChargeAt: org.trial_ends_at, tz }) : "";
  res.send(cancelPageHtml({ state: "confirm", orgName: org.name, sentence, token: req.params.token }));
}));

app.post("/billing/cancel/:token", wrap(async (req, res) => {
  res.set("Content-Type", "text/html");
  const orgId = verifyCancelToken(req.params.token);
  if (!orgId) return res.status(400).send(cancelPageHtml({ state: "invalid" }));
  const before = await query("SELECT name FROM orgs WHERE id=?", [orgId]);
  const out = await cancelOrgSubscription(orgId);
  if (!out.ok) return res.status(400).send(cancelPageHtml({ state: "invalid" }));
  res.send(cancelPageHtml({
    state: out.when === "now" ? "done_now" : "done_period_end",
    orgName: before[0]?.name, periodEnd: out.periodEnd,
  }));
}));

// Ops/test driver — the same path the tick takes. Super-admin only; `now` lets
// the suite stand on day 23, `dryRun` composes without sending or stamping.
app.post("/billing/trial-reminders/run", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const { now, dryRun } = req.body || {};
  const at = now ? new Date(now).getTime() : Date.now();
  // FIX-99: Steward's own staff run it for every organization at once, as the tick does.
  res.json(await require("../db/orgScope").acrossOrgs("trial reminders look at every organization", () =>
    processTrialReminders({ now: Number.isNaN(at) ? Date.now() : at, send: !dryRun })));
}));
return { handleBillingConfigError };
}

module.exports = {
  routers, mount,
};
