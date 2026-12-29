// server/core/planBack.js · FIX-161. A PLAN STEWARD LOST TRACK OF COMES BACK WITH ITS NEXT CHARGE.
//
// Emptying the Trash used to take a plan's row while Stripe went on charging the card. The charge was saved as a gift, and the
// plan stayed on no screen. A renewal paid for a plan Steward holds no row of now puts the row back, on the living person the
// gift lands on, and ties that gift to it. The first charge of a new plan is checkout's (server/webhooks/stripe/checkout.js).
//
// Only a plan Steward started for this organization (the subscription's own metadata says so), that is running and isn't ending.
//
// THE GIFT AND THE PLAN ARE TWO EVENTS, IN EITHER ORDER, SOMETIMES AT ONCE. Each writes its own row, then looks for the other's:
// putBack ties the gift already saved, tieLate the plan put back while the gift was being saved. Whichever is second finds both.
// A gift is still written only by recordGift; this sets which plan it belongs to.
//
// The plan's own rows are giving's: server/give/planBackRows.js makes and finds them, and registers here (onRows).
"use strict";
const { query, run } = require("../../db");
const OP = require("./onlinePerson");
const TL = require("../donors/timelineLine");

let ROWS = null;
const onRows = r => { ROWS = r; };
const rows = () => { if (!ROWS) require("../boot/signalReaders"); return ROWS; };

const RUNNING = ["active", "past_due"], LATE = ["past_due", "unpaid"], OVER = ["canceled", "incomplete_expired"];
const keyOf = subscriptionId => `plan_back:${subscriptionId}`;
const nothingThere = e => !!e && e.code === "resource_missing";
const idOf = x => (x && typeof x === "object" ? x.id : x) || null;

// What Stripe has to say, or an error that asks it to tell this event again (server/webhooks/stripe/index.js): answered as done,
// the plan would stay lost for another month.
async function asked(read) {
  try { return await read(); }
  catch (e) { if (nothingThere(e)) return null; throw Object.assign(e, { tellAgain: true }); }
}

// The payment behind an invoice. Newer events leave it out, so the invoice is read again.
async function paymentOf(stripe, account, inv) {
  const said = i => idOf(i && i.payment_intent) || ((i && i.payments && i.payments.data) || []).map(p => idOf(p.payment && p.payment.payment_intent)).find(Boolean) || null;
  return said(inv) || said(await asked(() => stripe.invoices.retrieve(inv.id, { expand: ["payments"] }, { stripeAccount: account })));
}

const giftOf = async (orgId, paymentId) => paymentId
  ? (await query("SELECT g.id, g.donor_id FROM gifts g WHERE g.org_id = ? AND g.stripe_payment_id = ? ORDER BY g.created_at LIMIT 1", [orgId, paymentId]))[0] || null : null;
const tie = (orgId, giftId, planId) => run("UPDATE gifts SET recurring_subscription_id = ? WHERE id = ? AND org_id = ? AND recurring_subscription_id IS NULL", [planId, giftId, orgId]);

// The gift's own person when it is saved already. Else the living person whose record names this plan. Else whoever has the
// address, or somebody new, with the marks of the record in the Trash the plan was known from.
async function whose(orgId, { gift, subscriptionId, inv, md, who }) {
  const onGift = gift ? await OP.planOwner(orgId, gift.donor_id) : null;
  if (onGift && onGift.live) return onGift.live;
  const [named] = await query(`SELECT id FROM donors WHERE org_id = ? AND stripe_subscription_id = ?
                                ORDER BY (deleted_at IS NULL AND erased_at IS NULL) DESC, created_at, id LIMIT 1`, [orgId, subscriptionId]);
  const own = named ? await OP.planOwner(orgId, named.id) : null;
  if (own && own.live) return own.live;
  const email = (own && own.email) || inv.customer_email || md.donor_email || null;
  if (!email) return null;
  return OP.personFor(orgId, { email, name: (own && own.name) || md.donor_name || inv.customer_name, ownId: own && own.trashed ? named.id : null, who });
}

// Set to end with the time already paid for, so it won't charge again. One set to end years from now still charges until then.
function endsNow(sub) {
  const until = sub.current_period_end || (((sub.items && sub.items.data) || [])[0] || {}).current_period_end || null;
  return !!sub.cancel_at_period_end || !!(sub.cancel_at && until && sub.cancel_at <= until);
}

const line = (orgId, donorId, who, subscriptionId, plan, how) => TL.timelineLine({ orgId, donorId, actorId: who.id, actorName: who.name, key: keyOf(subscriptionId), metadata: { via: "recurring" },
  note: `Gives ${plan.dollars != null ? TL.lineMoney(plan.dollars) + " " : ""}${TL.intervalWords(plan.interval)}. Steward had lost track of this plan, ${how}` });

// The plan's row, put back, or null when it isn't one to put back. `inv` is a paid renewal's invoice; `interval` what its line says.
async function putBack({ orgId, account, subscriptionId, inv, interval, stripe, who }) {
  const sub = await asked(() => stripe.subscriptions.retrieve(subscriptionId, {}, { stripeAccount: account }));
  const md = (sub && sub.metadata) || {};
  if (!sub || md.org_id !== orgId || !RUNNING.includes(sub.status) || endsNow(sub)) return null;
  const paymentId = await paymentOf(stripe, account, inv), gift = await giftOf(orgId, paymentId);
  const person = await whose(orgId, { gift, subscriptionId, inv, md, who });
  if (!person) return null;
  const { made, plan } = await rows().make(orgId, { donorId: person.id, subscriptionId, sub, md, inv, interval, customerId: idOf(inv.customer) || idOf(sub.customer) });
  if (!plan) return null;
  // Looked for again: it may have been saved while the row was being made.
  const saved = gift || await giftOf(orgId, paymentId);
  if (saved) await tie(orgId, saved.id, plan.id);
  if (!made) return plan;
  await OP.nowGives(orgId, person.id, { subscriptionId, customerId: plan.stripe_customer_id });
  await line(orgId, person.id, who, subscriptionId, plan, "so it was put back with this charge.");
  return plan;
}

// Somebody pressed Cancel the plan for a person whose own record is all that names it: Stripe is read now, and the row put back on
// that same record, so what she is asked to cancel has its amount and goes through the one cancel.
//   { plan } · { ended: true } it can't charge again, and the record says so · { why: "missing" | "elsewhere" | "silent" }
async function findNow({ orgId, account, donor, stripe, who }) {
  const subscriptionId = donor.stripe_subscription_id;
  let sub; try { sub = await asked(() => stripe.subscriptions.retrieve(subscriptionId, {}, { stripeAccount: account, timeout: 10000, maxNetworkRetries: 1 })); }
  catch (e) { console.error(`[plan] ${subscriptionId}: Stripe couldn't be read:`, e.message); return { why: "silent" }; }
  const md = (sub && sub.metadata) || {};
  if (!sub || (md.org_id && md.org_id !== orgId)) return { why: "missing" };
  if (OVER.includes(sub.status) || (["active", "trialing"].includes(sub.status) && endsNow(sub))) {
    await run("UPDATE donors SET stripe_subscription_status = 'canceled', updated_at = NOW() WHERE id = ? AND org_id = ? AND stripe_subscription_id = ?", [donor.id, orgId, subscriptionId]);
    return { ended: true };
  }
  const item = ((sub.items && sub.items.data) || [])[0], price = (item && item.price) || {};
  const cents = Number.isInteger(price.unit_amount) ? price.unit_amount * (item.quantity || 1) : null;
  const { made, plan } = await rows().make(orgId, { donorId: donor.id, subscriptionId, sub, md, inv: { amount_paid: cents }, interval: (price.recurring || {}).interval || null, customerId: idOf(sub.customer),
    status: sub.pause_collection ? "paused" : LATE.includes(sub.status) ? "past_due" : "active" });
  if (!plan || plan.donor_id !== donor.id) return { why: "elsewhere" };   // its charge came in this same moment and put it on somebody on file
  if (made) await line(orgId, donor.id, who, subscriptionId, plan, "so it was put back.");
  return { plan };
}

// A charge just saved as a gift with no plan: the plan may have been put back meanwhile. By the subscription Stripe named, else the
// customer's one running plan (the rule server/webhooks/stripe/gifts.js reads by). Answers the plan's id, or null.
async function tieLate({ orgId, giftId, subscriptionId = null, customerId = null }) {
  const planId = await rows().ofCharge(orgId, { subscriptionId, customerId });
  if (planId) await tie(orgId, giftId, planId);
  return planId;
}

// Put back rather than started: nobody is welcomed for it (server/webhooks/stripe/gifts.js, a membership's own plan).
async function wasPutBack(orgId, planId) {
  const s = planId ? await rows().subscriptionOf(orgId, planId) : null;
  return !!s && (await query("SELECT 1 AS y FROM interactions WHERE org_id = ? AND metadata->>'line_key' = ? LIMIT 1", [orgId, keyOf(s)])).length > 0;
}

module.exports = { onRows, putBack, findNow, tieLate, wasPutBack };
