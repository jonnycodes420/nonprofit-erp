// server/billing/closeTerms.js · BILL-1 item 2. WHAT A CLOSE LINK WAS SENT WITH, AND WHETHER IT STILL WORKS.
//
// Pure, except termsOf (which may read the link's own Stripe session). The page a close link opens, /admin's links
// table, Next charges and "Make a fresh link" all read these, so one link can't be two things on two screens.
//
// Two ages of link:
//   with page_token   a Steward page (/close/<token>), alive LINK_DAYS; Checkout is opened when she presses the button
//   without           the raw Stripe Checkout URL every link was before BILL-1. Stripe closes it after 24 hours.
//
// THE PLANTED DEFECT (BILL1_PLANT=bandprice, TEST_MODE=1): terms come from today's price list → bill1 §2 goes red.
"use strict";
const F = require("../../shared/numbers/orderFigures");
const { DEFAULT_TZ, orgToday, civilOf } = require("../../shared/numbers/orgTime");
const { closePlan, planAmountUsd, planInterval } = require("./closeLink");
const { computeTrialEnd } = require("./trialEnd");
const { wholeCents } = require("./stripeDates");
const { centsOf } = require("../../shared/numbers/amount");

const LINK_DAYS = 14;
const SESSION_MS = 86400000;
// Stripe refuses a first charge under 48 hours away.
const LEAD_MS = 2 * 86400000 + 3600000;
const plant = () => (process.env.TEST_MODE === "1" ? process.env.BILL1_PLANT || "" : "");
const ms = v => new Date(v).getTime();

const endsAt = r => (r.expires_at ? ms(r.expires_at) : ms(r.created_at) + SESSION_MS);
// completed · replaced · expired · too_late (its first charge day is here or gone) · open
function closeState(r, now = Date.now()) {
  if (r.status === "completed" || r.checkout_completed_at) return "completed";
  if (r.replaced_by) return "replaced";
  if (r.expired_at || endsAt(r) <= now) return "expired";
  const t = termsFromRow(r, now);
  if (r.first_charge_on && ms(t.firstChargeAt) < now + LEAD_MS) return "too_late";
  return "open";
}
const listCents = plan => centsOf(String(planAmountUsd(plan)));

// The row's own terms. `fromRow` is false when the row predates BILL-1 and never kept its price.
function termsFromRow(r, now = Date.now()) {
  const tz = r.timezone || DEFAULT_TZ, plan = closePlan(r.plan);
  const own = r.price_cents != null && plant() !== "bandprice";
  const day = r.first_charge_on ? civilOf(r.first_charge_on) : null;
  const at = day ? F.noonIn(day, tz) : computeTrialEnd(now);
  return { fromRow: own, priceCents: own ? wholeCents(r.price_cents) : plan ? listCents(plan) : null, every: r.billing_every || (plan ? planInterval(plan) : "month"),
    priceId: r.stripe_price_id || null, setupCents: wholeCents(r.setup_cents) || 0, setupPriceId: r.setup_price_id || null,
    tz, firstChargeAt: at.toISOString(), firstChargeOn: orgToday({ timezone: tz }, at), fixedDay: !!day,
    planName: plan ? plan.name : "Steward" };
}
// The day a link told her: its own fixed day, else thirty days after it was made, which is what its page said.
function agreedDay(r) {
  if (r.first_charge_on) return civilOf(r.first_charge_on);
  return orgToday({ timezone: r.timezone || DEFAULT_TZ }, computeTrialEnd(ms(r.created_at)));
}
// The agreed terms, for certain: the row's, or (an older row) the price on the Checkout session it was sent with.
// Never today's price list: when neither can be read, there are no terms and nothing is made.
async function termsOf(stripe, r, now = Date.now()) {
  const t = termsFromRow(r, now);
  if (plant() === "bandprice") return { ...t, priceId: process.env.STRIPE_PRICE_R500_MONTHLY };   // today's list, the defect
  if (t.fromRow) return t;
  if (!stripe || !r.stripe_session_id) return null;
  const s = await stripe.checkout.sessions.retrieve(r.stripe_session_id, { expand: ["line_items"] });
  const items = (s.line_items && s.line_items.data) || [];
  const rec = items.find(i => i.price && i.price.recurring), once = items.find(i => i.price && !i.price.recurring);
  if (!rec || !Number.isInteger(rec.price.unit_amount)) return null;
  return { ...t, fromRow: true, priceCents: rec.price.unit_amount, every: rec.price.recurring.interval, priceId: rec.price.id,
    setupCents: once ? once.price.unit_amount : 0, setupPriceId: once ? once.price.id : null };
}
const linkUrl = (r, appUrl) => (r.page_token ? `${appUrl}/close/${r.page_token}` : r.checkout_url);
const STATE_WORDS = { completed: "Signed", replaced: "Replaced by a newer link", expired: "Expired unpaid", too_late: "Expired unpaid: its first charge day is too close", open: "Waiting" };

module.exports = { LINK_DAYS, SESSION_MS, LEAD_MS, closeState, termsFromRow, termsOf, agreedDay, linkUrl, endsAt, STATE_WORDS };
