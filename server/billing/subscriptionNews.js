// server/billing/subscriptionNews.js · FIX-175 item 3. IS THIS STRIPE EVENT NEWS ABOUT THE SUBSCRIPTION SHE HAS NOW?
//
// The billing webhook finds the organization by its customer or its metadata, and one organization can have had several
// subscriptions. So before a subscription or invoice event changes anything on the org, it is compared with the one on file:
//   "another"   it is about a different subscription: nothing on the org changes
//   "over"      it is about hers, which has ended: it starts nothing. `untold` when Steward still calls it running
//   "hers"      it counts. `live` is the subscription as Stripe has it now, when Stripe was asked
// Stripe is asked every time, because events arrive late and out of order: one Steward couldn't save is told again minutes
// or days later (item 4), and a failed payment told after she has paid would lock her out. Only an end is taken as said. When Stripe can't be asked, the event isn't saved and is told again,
// except an update or a payment from the last five minutes for one Steward calls running: that is Stripe's own fresh word.
//
// `attaching` is the same question for a finished Checkout, before its subscription is written on her row.
"use strict";
const ORG = require("../orgs/billingOrg");
const SECOND = require("./secondPlan");
const { idOf, invoiceSubscription } = require("./stripeDates");

const FRESH_MS = 5 * 60000;
const COUNTS = ["active", "trialing", "past_due"];

const good = sub => ["active", "trialing"].includes(sub.status);

async function newsFor({ query, stripe }, orgId, event, now = Date.now()) {
  const org = await ORG.orgById(query, orgId);
  if (!org) return { about: "another", held: null, live: null };
  const obj = event.data.object, held = org.stripe_subscription_id || null;
  if (!held) return { about: "hers", held, live: null };   // a first event can arrive before Checkout's own
  if ((event.type.startsWith("invoice.") ? invoiceSubscription(obj) : idOf(obj)) !== held) return { about: "another", held, live: null };
  const ended = ORG.ended(org);
  if (event.type === "customer.subscription.deleted") return { about: ended ? "over" : "hers", held, live: null };   // an end is final
  const s = await ORG.subscriptionNow(stripe, org);
  if (s.state === "unread") {
    if (!ended && event.type !== "invoice.payment_failed" && !(event.created && now - event.created * 1000 > FRESH_MS)) return { about: "hers", held, live: null };
    throw new Error(`Stripe couldn't be asked whether ${held} is running`);
  }
  const over = s.state !== "running" || (ended && !COUNTS.includes(s.sub.status));
  return { about: over ? "over" : "hers", held, live: s.sub, untold: !ended && !!s.sub && ORG.OVER.includes(s.sub.status) };
}

//   { attach: true, held, sub }     write it, only while `held` is still the one on file
//   { attach: false, why }          "over": it has ended since. "other": a different one is paid up, and stays. "gone": no such org
async function attaching({ query, stripe, opsAlert = null }, orgId, subId) {
  const org = orgId ? await ORG.orgById(query, orgId) : null, held = (org && org.stripe_subscription_id) || null;
  if (orgId && !org) { console.error(`[billing] CRITICAL: a Checkout for ${subId} names ${orgId}, which doesn't exist. Nothing was changed; cancel the subscription in Stripe.`); return { attach: false, why: "gone", held, sub: null }; }
  if (!subId || !stripe) return { attach: true, held, sub: null };
  const now = await ORG.subscriptionNow(stripe, { stripe_subscription_id: subId });
  if (now.state === "unread") throw new Error(`Stripe couldn't be asked whether ${subId} is running`);
  if (now.state !== "running") { console.error(`[billing] ${subId} had ended before its Checkout was saved: nothing was started for ${orgId || "a new organization"}`); return { attach: false, why: "over", held, sub: null }; }
  if (held && held !== subId) {
    const has = await ORG.subscriptionNow(stripe, org);
    if (has.state === "unread") throw new Error(`Stripe couldn't be asked whether ${held} is running`);
    // Only one in good standing keeps its place. She may be read-only because the old one is past due, unpaid or paused, and
    // this is her paying again: it goes on file, or she would be charged and stay locked out.
    const runs = has.state === "running", keep = runs && (good(has.sub) || !good(now.sub));
    // FIX-214: two are running, so Jonathan is told. Nothing waits for the email, and nothing in Stripe is changed.
    if (runs) SECOND.check({ query, stripe, opsAlert }, orgId, ORG.stopping(has.sub) ? { body: SECOND.AFTER_STOP } : { atLeast: 2 });
    if (runs && !keep) console.error(`[billing] CRITICAL: ${orgId} subscribed again with ${subId} while ${held} is ${has.sub.status}. Steward holds ${subId} now; cancel ${held} in Stripe.`);
    if (keep) {
      console.error(`[billing] CRITICAL: ${orgId} finished a Checkout for ${subId} while ${held} is running. She would be charged twice. Steward keeps ${held}; cancel one of them in Stripe.`);
      return { attach: false, why: "other", held, sub: now.sub };
    }
  }
  return { attach: true, held, sub: now.sub };
}
// The row changed while Stripe was being asked: not saved, so it is told again and read afresh.
const kept = (r, orgId) => { if (!r.changes) throw new Error(`${orgId}'s subscription changed while a Checkout was being saved`); };
// What a new subscription on her row does to the last one's failed payment. Fixed SQL, for the UPDATE that attaches it.
const OWES = "grace_until=COALESCE(grace_until, NOW() + INTERVAL '7 days')";
const PAID_UP = "grace_until=NULL, billing_failed_cents=NULL, billing_failed_at=NULL, billing_next_attempt_at=NULL";
module.exports = { newsFor, attaching, kept, OWES, PAID_UP };
