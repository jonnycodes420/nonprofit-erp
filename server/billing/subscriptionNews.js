// server/billing/subscriptionNews.js · FIX-175 item 3. IS THIS STRIPE EVENT NEWS ABOUT THE SUBSCRIPTION SHE HAS NOW?
//
// The billing webhook finds the organization by its customer or its metadata, and one organization can have had several
// subscriptions. So before a subscription or invoice event changes anything on the org, it is compared with the one on file:
//   "another"   it is about a different subscription: nothing on the org changes
//   "over"      it is about hers, which has ended: nothing on the org changes
//   "hers"      it counts. `live` is the subscription as Stripe has it now, when Stripe was asked
// Stripe is asked when Steward already calls hers ended, and when the event is late: a message Steward couldn't save is
// told again for up to three days (item 4), and by then it can be about a day that has passed.
"use strict";
const ORG = require("../orgs/billingOrg");
const { idOf, invoiceSubscription } = require("./stripeDates");

const LATE_MS = 5 * 60000;
const COUNTS = ["active", "trialing", "past_due"];

async function newsFor({ query, stripe }, orgId, event, now = Date.now()) {
  const org = await ORG.orgById(query, orgId);
  if (!org) return { about: "another", held: null, live: null };
  const obj = event.data.object, held = org.stripe_subscription_id || null;
  if (!held) return { about: "hers", held, live: null };   // a first event can arrive before Checkout's own
  if ((event.type.startsWith("invoice.") ? invoiceSubscription(obj) : idOf(obj)) !== held) return { about: "another", held, live: null };
  const ended = ORG.ended(org), late = !!event.created && now - event.created * 1000 > LATE_MS;
  if (event.type === "customer.subscription.deleted") return { about: ended ? "over" : "hers", held, live: null };   // an end is final
  if (!ended && !late) return { about: "hers", held, live: null };
  const s = await ORG.subscriptionNow(stripe, org);
  if (s.state === "unread") throw new Error(`Stripe couldn't be asked whether ${held} is running`);
  const over = s.state !== "running" || (ended && !COUNTS.includes(s.sub.status));
  return { about: over ? "over" : "hers", held, live: s.sub };
}
module.exports = { newsFor };
