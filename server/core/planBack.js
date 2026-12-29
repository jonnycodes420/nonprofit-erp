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
// The row, the person's own record and the line are one save. What follows it (the gift, and what Stripe says by then) is done
// again when Stripe tells the event again: every error here asks for that (unfinished).
// A gift is still written only by recordGift; this sets which plan it belongs to.
//
// The plan's own rows are giving's: server/give/planBackRows.js makes and finds them, and registers here (onRows).
"use strict";
const { query, run, withAmbientTransaction } = require("../../db");
const OP = require("./onlinePerson");
const TL = require("../donors/timelineLine");
const { plans } = require("./runningPlans");

let ROWS = null;
const onRows = r => { ROWS = r; };
const rows = () => { if (!ROWS) require("../boot/signalReaders"); return ROWS; };

const OVER = ["canceled", "incomplete_expired"], LATE = ["past_due", "unpaid", "incomplete"];
const keyOf = subscriptionId => `plan_back:${subscriptionId}`;
const nothingThere = e => !!e && e.code === "resource_missing";
const orgOf = async id => (await query("SELECT * FROM orgs WHERE id = ?", [id]))[0];
const idOf = x => (x && typeof x === "object" ? x.id : x) || null;

// What Stripe has to say; null when it has no such thing.
async function asked(read) {
  try { return await read(); } catch (e) { if (nothingThere(e)) return null; throw e; }
}
// An error here asks Stripe to tell the event again (server/webhooks/stripe/index.js): answered as done, the plan would stay
// lost for another month.
async function orAgain(f) { try { return await f(); } catch (e) { throw Object.assign(e, { tellAgain: true }); } }

// How a plan is, by Stripe's own word (giving's rule: server/give/planChanges.js). "over" is one that won't charge again. One
// that is late can still charge, and so can one whose first payment hasn't worked yet.
function stateOf(sub) {
  if (OVER.includes(sub.status) || (!LATE.includes(sub.status) && plans().endsSoon(sub))) return "over";
  return plans().pausedThere(sub) ? "paused" : LATE.includes(sub.status) ? "past_due" : "active";
}

// The payment behind an invoice. Newer events leave it out, so the invoice is read again.
async function paymentOf(stripe, account, inv) {
  const said = i => idOf(i && i.payment_intent) || ((i && i.payments && i.payments.data) || []).map(p => idOf(p.payment && p.payment.payment_intent)).find(Boolean) || null;
  return said(inv) || said(await asked(() => stripe.invoices.retrieve(inv.id, { expand: ["payments"] }, { stripeAccount: account })));
}

const giftOf = async (orgId, paymentId) => paymentId
  ? (await query("SELECT g.id, g.donor_id FROM gifts g WHERE g.org_id = ? AND g.stripe_payment_id = ? ORDER BY g.created_at LIMIT 1", [orgId, paymentId]))[0] || null : null;
// `sure`: Stripe named the plan this payment is for, so a gift that was guessed onto another plan moves to it.
const tie = (orgId, giftId, planId, sure) => run(`UPDATE gifts SET recurring_subscription_id = ? WHERE id = ? AND org_id = ? AND recurring_subscription_id ${sure ? "IS DISTINCT FROM ?" : "IS NULL"}`, [planId, giftId, orgId, ...(sure ? [planId] : [])]);

// Whose record names this plan, or its Stripe customer: { live } the person on file, or { trashed, email, name, id } what the one
// in the Trash says, so whoever is made for this charge has their address and their marks. Null when nobody's does.
async function knownBy(orgId, { subscriptionId = null, customerId = null }) {
  const [named] = await query(`SELECT id FROM donors WHERE org_id = ? AND (stripe_subscription_id = ? OR stripe_customer_id = ?)
                                ORDER BY (deleted_at IS NULL AND erased_at IS NULL) DESC, (stripe_subscription_id = ?) DESC NULLS LAST, created_at, id LIMIT 1`, [orgId, subscriptionId, customerId, subscriptionId]);
  return named ? { ...(await OP.planOwner(orgId, named.id)), id: named.id } : null;
}

// The gift's own person when it is saved already. Else the living person whose record names this plan. Else whoever has the
// address, or somebody new, with the marks of the record in the Trash the plan was known from.
async function whose(orgId, { gift, subscriptionId, customerId, inv, md, who }) {
  const onGift = gift ? await OP.planOwner(orgId, gift.donor_id) : null;
  if (onGift && onGift.live) return onGift.live;
  const own = await knownBy(orgId, { subscriptionId, customerId });
  if (own && own.live) return own.live;
  const email = (own && own.email) || inv.customer_email || md.donor_email || null;
  if (!email) return null;
  return OP.personFor(orgId, { email, name: (own && own.name) || md.donor_name || inv.customer_name, ownId: own && own.trashed ? own.id : null, who });
}

const line = (orgId, donorId, who, subscriptionId, plan, how) => TL.writeTimelineLine({ orgId, donorId, actorId: who.id, actorName: who.name, key: keyOf(subscriptionId), metadata: { via: "recurring" },
  note: `Gives ${plan.dollars != null ? TL.lineMoney(plan.dollars) + " " : ""}${TL.intervalWords(plan.interval)}. Steward had lost track of this plan, ${how}` });

// The plan's row, put back, or null when it isn't one to put back. `inv` is a paid renewal's invoice; `interval` what its line says.
// { plan, gift }: `gift` is this charge's, when it is saved already.
const putBack = o => orAgain(async () => {
  const { orgId, account, subscriptionId, inv, interval, stripe, who } = o;
  const paymentId = await paymentOf(stripe, account, inv);
  if (!(await rows().of(orgId, subscriptionId))) {
    const sub = await asked(() => stripe.subscriptions.retrieve(subscriptionId, {}, { stripeAccount: account }));
    const md = (sub && sub.metadata) || {}, state = sub && stateOf(sub), customerId = idOf(inv.customer) || idOf(sub && sub.customer);
    if (!sub || md.org_id !== orgId || state === "over" || sub.status === "incomplete") return null;
    const person = await whose(orgId, { gift: await giftOf(orgId, paymentId), subscriptionId, customerId, inv, md, who });
    if (!person) return null;
    const org = await orgOf(orgId);
    await withAmbientTransaction(async () => {   // this charge was paid, so a plan that is late since is late for its next one, which Stripe tells by itself
      const { made, plan } = await rows().make(org, { donorId: person.id, subscriptionId, sub, md, inv, interval, customerId, status: state === "paused" ? "paused" : "active" });
      if (!made) return;
      await OP.nowGives(orgId, person.id, { subscriptionId, customerId });
      await line(orgId, person.id, who, subscriptionId, plan, "so it was put back with this charge.");
    });
  }
  return finish({ ...o, paymentId });
});
// What follows the save. Safe to do again.
async function finish({ orgId, account, subscriptionId, paymentId, stripe, who }) {
  const held = await rows().of(orgId, subscriptionId);
  if (!held) return null;
  const gift = await giftOf(orgId, paymentId);
  if (gift) await tie(orgId, gift.id, held.id, true);
  // Ended or paused in Stripe while the row was being made: that message found no row to change, so Stripe is asked once more.
  const sub = held.status === "active" ? await asked(() => stripe.subscriptions.retrieve(subscriptionId, {}, { stripeAccount: account })) : null;
  if (sub && OVER.includes(sub.status)) await plans().endedInStripe(orgId, held.id, { ...who, kind: "system" });
  else if (sub && stateOf(sub) === "paused") await rows().paused(orgId, held.id);
  return { plan: await rows().of(orgId, subscriptionId), gift };
}
// Put back in the last four days (Stripe tells an event again for three), so its charge told again finishes what an error cut off.
const unfinished = plan => putBackSince(plan.org_id, plan.stripe_subscription_id, "AND date >= to_char(NOW() - INTERVAL '5 days', 'YYYY-MM-DD') AND created_at > NOW() - INTERVAL '4 days'");
const putBackSince = async (orgId, subscriptionId, when = "") =>
  (await query(`SELECT 1 AS y FROM interactions WHERE org_id = ? AND type = 'activity' ${when} AND metadata->>'line_key' = ? LIMIT 1`, [orgId, keyOf(subscriptionId)])).length > 0;

// Somebody pressed Cancel the plan for a person whose own record is all that names it: Stripe is read now, and the row put back on
// that same record, so what she is asked to cancel has its amount and goes through the one cancel.
//   { plan } · { ended: true } it can't charge again, and the record says so · { why: "missing" | "elsewhere" | "silent" }
async function findNow({ orgId, account, donor, stripe, who }) {
  const subscriptionId = donor.stripe_subscription_id;
  let sub; try { sub = await asked(() => stripe.subscriptions.retrieve(subscriptionId, {}, { stripeAccount: account, timeout: 10000, maxNetworkRetries: 1 })); }
  catch (e) { console.error(`[plan] ${subscriptionId}: Stripe couldn't be read:`, e.message); return { why: "silent" }; }
  const md = (sub && sub.metadata) || {};
  if (!sub || (md.org_id && md.org_id !== orgId)) return { why: "missing" };
  if (stateOf(sub) === "over") {
    await run("UPDATE donors SET stripe_subscription_status = 'canceled', updated_at = NOW() WHERE id = ? AND org_id = ? AND stripe_subscription_id = ?", [donor.id, orgId, subscriptionId]);
    return { ended: true };
  }
  const item = ((sub.items && sub.items.data) || [])[0], price = (item && item.price) || {};
  const cents = Number.isInteger(price.unit_amount) ? price.unit_amount * (item.quantity || 1) : null;
  const org = await orgOf(orgId), plan = await withAmbientTransaction(async () => {
    const back = await rows().make(org, { donorId: donor.id, subscriptionId, sub, md, inv: { amount_paid: cents }, interval: (price.recurring || {}).interval || null, customerId: idOf(sub.customer), status: stateOf(sub) });
    if (back.made) await line(orgId, donor.id, who, subscriptionId, back.plan, "so it was put back.");
    return back.plan;
  });
  return plan && plan.donor_id === donor.id ? { plan } : { why: "elsewhere" };   // its charge came in this same moment and put it on somebody on file
}

// A charge just saved as a gift with no plan: the plan may have been put back meanwhile. By the subscription Stripe named, else the
// customer's one running plan (the rule server/webhooks/stripe/gifts.js reads by). Answers the plan, or null.
async function tieLate({ orgId, giftId, subscriptionId = null, customerId = null }) {
  const plan = await rows().ofCharge(orgId, { subscriptionId, customerId });
  if (plan) await tie(orgId, giftId, plan.id, false);
  return plan;
}

// Put back rather than started: nobody is welcomed for it (a membership's own plan, server/webhooks/stripe/gifts.js; the journeys
// and sequences for a first gift or a new monthly one, server/outreach/handlers/giftFacts.js).
async function wasPutBack(orgId, planId) {
  const s = planId ? await rows().subscriptionOf(orgId, planId) : null;
  return !!s && putBackSince(orgId, s);
}

module.exports = { onRows, putBack, unfinished, findNow, knownBy, tieLate, wasPutBack };
