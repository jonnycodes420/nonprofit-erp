// server/billing/orgAccess.js · WHAT AN ORGANIZATION'S PLAN LETS IT DO: trial, locked or open, and its limits.
// SPLIT-2: moved VERBATIM from server.js, by way of server/boot/helpers-7.js (FIX-173). Each "SPLIT-2 server.js piece N"
// block is server.js's own text; tests read the whole through readSource("server.js"). New code goes INSIDE a block.
const __boot = require("../boot/share");
const __share = __boot.share;
let AGENT_TRIAL_PLAN_ALLOWANCE, CANCEL_LINK_DAYS, PLAN_LIMITS, RECOVERY_SECRET, SOFT_BAND_PLANS, billingModeStatus, billingStripe, billingStripeMode, crypto, query;
__boot.register(c => {
  if ("AGENT_TRIAL_PLAN_ALLOWANCE" in c) AGENT_TRIAL_PLAN_ALLOWANCE = c.AGENT_TRIAL_PLAN_ALLOWANCE;
  if ("CANCEL_LINK_DAYS" in c) CANCEL_LINK_DAYS = c.CANCEL_LINK_DAYS;
  if ("PLAN_LIMITS" in c) PLAN_LIMITS = c.PLAN_LIMITS;
  if ("RECOVERY_SECRET" in c) RECOVERY_SECRET = c.RECOVERY_SECRET;
  if ("SOFT_BAND_PLANS" in c) SOFT_BAND_PLANS = c.SOFT_BAND_PLANS;
  if ("billingModeStatus" in c) billingModeStatus = c.billingModeStatus;
  if ("billingStripe" in c) billingStripe = c.billingStripe;
  if ("billingStripeMode" in c) billingStripeMode = c.billingStripeMode;
  if ("crypto" in c) crypto = c.crypto;
  if ("query" in c) query = c.query;
});

// SPLIT-2 server.js piece 581

// ── Billing helpers ────────────────────────────────────────────────────────
function trialCanceled(org) {
  const status = org.subscription_status || "";
  if (status !== "canceled" && status !== "cancelled") return false;
  const end = org.trial_ends_at ? new Date(org.trial_ends_at).getTime() : null;
  return !!end && end > Date.now();
}
// SPLIT-2 end
// SPLIT-2 server.js piece 582
function getOrgAccessState(org) {
  const status = org.subscription_status || "trialing";
  const now = Date.now();
  const graceUntil = org.grace_until ? new Date(org.grace_until).getTime() : null;
  if (status === "active" || status === "trialing") return "full";
  // FIX-32: cancelled inside the free thirty days: nothing was charged and
  // nothing is taken away until the trial's own end date.
  if (trialCanceled(org)) return "full";
  if (status === "past_due" || status === "canceled" || status === "cancelled") {
    if (graceUntil && now < graceUntil) return "warning";
    return "read_only";
  }
  if (status === "trial_expired") return "read_only";
  return "full";
}
// SPLIT-2 end
// SPLIT-2 server.js piece 583

async function checkWriteAccess(req, res, next) {
  try {
    const orgs = await query("SELECT subscription_status, grace_until, trial_ends_at FROM orgs WHERE id=?", [req.user.orgId]);
    if (orgs.length && getOrgAccessState(orgs[0]) === "read_only") {
      return res.status(402).json({ error: "subscription_required", message: "Your account is in read-only mode. Reactivate your subscription to make changes." });
    }
  } catch (e) { console.error("checkWriteAccess error:", e); }
  next();
}
// SPLIT-2 end
// SPLIT-2 server.js piece 584

// ── Billing ────────────────────────────────────────────────────────────────

// The orgs column that holds the platform billing customer for the CURRENT
// Stripe mode. A customer created in test mode doesn't exist under a live key
// (and vice-versa), so each mode gets its own column — stripe_customer_id is the
// LIVE customer (existing prod values are live), stripe_customer_id_test the
// test one. Never overwrite the other mode's column.
function billingCustomerColumn() {
  return billingStripeMode() === "test" ? "stripe_customer_id_test" : "stripe_customer_id";
}
// SPLIT-2 end
// SPLIT-2 server.js piece 586

async function checkBillingPriceModes() {
  // ORDER-3 item 1: every band's three prices, their amounts, the product and the key
  // (server/billing/readiness.js), not only the variables that happen to be set.
  const r = await require("./readiness").check({ stripe: billingStripe });
  const status = { mode: r.mode, checked: r.checked, ok: r.ok, prices: r.problems, problems: r.problems, missing: r.missing,
    sentence: r.sentence, ordersBlocked: r.ordersBlocked, unreachable: r.unreachable, checkedAt: r.checkedAt };
  billingModeStatus = status; __share({ billingModeStatus });
  return status;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 587

// Run the check once shortly after boot (non-blocking) and log loudly on a mismatch.
function scheduleBillingModeCheck() {
  // ORDER-3: at boot and every hour after (readiness.schedule; never in a test run). A miss is loud.
  const runOnce = () => checkBillingPriceModes().then(s => {
    if (s.ok === true) console.log(`[billing] ready: ${s.sentence}`);
    else if (s.ok === false) console.error(`[billing] ============================================================\n[billing] NOT READY: ${s.sentence}\n[billing] ============================================================`);
    else console.warn(`[billing] ${s.sentence}`);
  }).catch(e => console.error("[billing] readiness check failed:", e && e.message));
  require("./readiness").schedule(runOnce);
}
// SPLIT-2 end
// SPLIT-2 server.js piece 592
function signCancelToken(orgId, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ cancelOrgId: orgId, exp: now + CANCEL_LINK_DAYS * 86400000 })).toString("base64url");
  const sig = crypto.createHmac("sha256", RECOVERY_SECRET).update("cancel:" + payload).digest("base64url");
  return `${payload}.${sig}`;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 594

async function agentTrialAllowance(orgId) {
  const [org] = await query("SELECT subscription_status FROM orgs WHERE id=?", [orgId]);
  const status = (org && org.subscription_status) || "trialing";
  // Anything that is not still trialing is a paying (or formerly paying) org:
  // active, past_due, canceled. Only the free window is capped.
  if (status !== "trialing") return { capped: false, status };
  const [row] = await query("SELECT COUNT(*)::int AS c FROM agent_instructions WHERE org_id=?", [orgId]);
  const used = Number(row && row.c) || 0;
  return {
    capped: true, status, used, allowance: AGENT_TRIAL_PLAN_ALLOWANCE,
    left: Math.max(0, AGENT_TRIAL_PLAN_ALLOWANCE - used),
    exhausted: used >= AGENT_TRIAL_PLAN_ALLOWANCE,
  };
}
// SPLIT-2 end
// SPLIT-2 server.js piece 614

// Returns the limits actually in effect for an org, accounting for trial state
function effectivePlanLimits(org) {
  const status = org.subscription_status || "trialing";
  if (status === "trialing") return PLAN_LIMITS.trial; // Team limits during trial
  return PLAN_LIMITS[org.plan] || PLAN_LIMITS.core;
}
// SPLIT-2 end
// SPLIT-2 server.js piece 615

async function checkPlanLimit(org, dimension) {
  const limits = effectivePlanLimits(org);
  const limit = limits[dimension];
  let current = 0;
  if (dimension === "seats") {
    const rows = await query("SELECT COUNT(*) AS c FROM users WHERE org_id=? AND deactivated_at IS NULL", [org.id]); // removed users free their seat (BUILD-75 C.3)
    current = Number(rows[0]?.c) || 0;
  } else if (dimension === "records") {
    const rows = await query("SELECT COUNT(*) AS c FROM donors WHERE org_id=? AND deleted_at IS NULL", [org.id]);
    current = Number(rows[0]?.c) || 0;
  }
  const isTrial = (org.subscription_status || "trialing") === "trialing";
  // Soft bands: a paid Core/Team org is never hard-blocked at the band for
  // launch (brief BUILD-24 §5). Still returns current/limit for display.
  if (!isTrial && SOFT_BAND_PLANS.has(org.plan)) return { allowed: true, current, limit, isTrial: false, soft: true };
  return { allowed: current < limit, current, limit, isTrial };
}
// SPLIT-2 end

__share({ trialCanceled, getOrgAccessState, checkWriteAccess, billingCustomerColumn, checkBillingPriceModes, scheduleBillingModeCheck, signCancelToken, agentTrialAllowance, effectivePlanLimits, checkPlanLimit });
