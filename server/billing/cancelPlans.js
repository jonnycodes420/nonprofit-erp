// server/billing/cancelPlans.js · FIX-214 item 5. SHE PRESSES CANCEL, AND EVERY PLAN RUNNING FOR HER STOPS.
//
//   BEFORE its first charge   the subscription is canceled outright. Zero charges, ever: the promise the Checkout page
//                             made, kept.
//   AFTER a charge            it stops at the end of the period she paid for, and is never charged again.
//
// This is the only place Steward ever stops a second subscription, and only because a person pressed Cancel. No refund.
//
//   { ok: true, when: "now" | "period_end", neverCharged?, periodEnd?, alreadyCanceled?, noSubscription?, freeOfCharge? }
//   { ok: false, error, message, partial? }   something can still charge her, and her row doesn't say canceled
"use strict";
const ORG = require("../orgs/billingOrg");
const ONE = require("../orgs/oneTurn");
const SECOND = require("./secondPlan");
const { cancelDayOf, iso, periodEndOf } = require("./stripeDates");

const PARTLY = "One Steward plan was canceled and another couldn't be. You can still be charged. Try again in a minute, or ask your Steward contact.";
const NOT = "Your Steward plan couldn't be canceled. You can still be charged. Try again in a minute, or ask your Steward contact.";
const BUSY = "Somebody at your organization is signing up right now, so nothing was canceled. Try again in a minute.";

// Never charged yet: in its free time, or its first payment never went in.
const free = sub => ["trialing", "incomplete", "paused"].includes(sub.status);
// One of them, stopped. { sub, now, day } or { sub, failed }.
async function stop(stripe, sub) {
  const later = s => ({ sub: s, now: false, day: cancelDayOf(s) || periodEndOf(s) });
  if (ORG.stopping(sub) && !free(sub)) return later(sub);
  try {
    if (free(sub)) { await stripe.subscriptions.cancel(sub.id, {}, ORG.ASK); return { sub, now: true, day: iso(sub.trial_end) }; }
    return later({ ...sub, ...(await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true }, ORG.ASK)) });
  } catch (e) {
    // It may have ended by itself, or Stripe did it and the answer was lost.
    const s = await ORG.subscriptionNow(stripe, { stripe_subscription_id: sub.id });
    if (s.state === "ended") return { sub, now: true, day: iso(sub.trial_end) };
    // Past due is asked by its own flag: `stopping` is only for one in good standing.
    if (s.state === "running" && s.sub && (ORG.stopping(s.sub) || s.sub.cancel_at_period_end) && !free(s.sub)) return later(s.sub);
    console.error(`[billing] ${sub.id} couldn't be canceled:`, e && e.message);
    return { sub, failed: true };
  }
}

async function cancelAll(d, orgId) {
  const out = await ONE.turn(orgId, () => inTurn(d, orgId));
  return out.busy ? { ok: false, error: "signup_busy", message: BUSY } : out;
}
async function inTurn({ query, run, billingStripe: stripe, billingCustomerColumn, planFromSubscription, opsAlert, linkedSubs, everPaid }, orgId) {
  const org = await ORG.orgById(query, orgId);
  if (!org) return { ok: false, error: "org_not_found" };
  const held = org.stripe_subscription_id || null, customer = org[billingCustomerColumn()] || null;
  if (held && !stripe) return { ok: false, error: "stripe_not_configured" };
  // "You were never charged" is said only when nothing was ever paid, the setup fee included.
  const now = async extra => ({ ok: true, when: "now", neverCharged: !(await everPaid(query, orgId)), ...extra });
  // An organization with neither has never been to Checkout, so there is nothing to ask about.
  const all = stripe && (held || customer) ? await ORG.runsFor(stripe, { ...org, also: await linkedSubs(query, orgId) }, customer) : { state: "read", subs: [] };
  if (all.state === "unread") return { ok: false, error: "stripe_unreachable", message: ORG.UNREAD };
  if (!all.subs.length) {
    if (ORG.ended(org)) return { ok: true, when: "period_end", alreadyCanceled: true, periodEnd: org.current_period_end };
    // Nothing behind the plan (a manual grant, a trial that never went through Checkout, one that ended by itself): there is
    // nothing to charge. It ends here, and FIX-32 keeps the free time she still has.
    await run("UPDATE orgs SET subscription_status='canceled', grace_until=CASE WHEN trial_ends_at > NOW() AND stripe_subscription_id IS NOT NULL THEN trial_ends_at ELSE NOW() + INTERVAL '3 days' END WHERE id=?", [orgId]);
    return now({ noSubscription: true });
  }

  // The one on file last, so an end Stripe tells about it never arrives before what became of the others is known.
  const done = [];
  for (const sub of [...all.subs].sort((a, b) => (a.id === held) - (b.id === held))) done.push(await stop(stripe, sub));
  const failed = done.filter(x => x.failed), good = x => ["active", "trialing"].includes(x.sub.status);
  const later = done.filter(x => !x.failed && !x.now).sort((a, b) => good(b) - good(a) || new Date(b.day) - new Date(a.day));
  // What her row holds from here: one that can still charge her, else one in good standing (a past due one
  // would call her past due while she has paid), else the one that runs longest. Otherwise the end of a
  // shorter one would close her account early, or call her canceled while another charges.
  const stays = failed.find(x => x.sub.id === held) || failed[0] || later.find(x => x.sub.id === held && x.day === later[0].day && good(x) === good(later[0])) || later[0] || null;
  const keep = async () => {
    if (stays && stays.sub.id !== held && !(await ORG.putOnFile(run, billingCustomerColumn(), orgId, held, stays.sub, planFromSubscription(stays.sub))))
      console.error(`[billing] ${orgId}: ${stays.sub.id} wasn't put on file: the one on file changed meanwhile`);
  };
  if (failed.length) {
    await keep();
    const partial = done.length > failed.length;
    if (all.subs.length > 1) await SECOND.tell({ query, opsAlert }, orgId, `Somebody there pressed Cancel. Stripe stopped ${done.length - failed.length} of ${done.length} subscriptions and refused the rest, so this organization can still be charged. Steward doesn't call it canceled. Look at it in Stripe.`, "cancel_left_one");
    return { ok: false, error: "stripe_error", partial, message: partial ? PARTLY : NOT };
  }
  if (stays) {
    await keep();
    await run("UPDATE orgs SET current_period_end=COALESCE(?, current_period_end), billing_cancel_at=? WHERE id=?", [stays.day, stays.day, orgId]);
    console.log(`[billing] ${orgId} set to cancel at period end ${stays.day} (${done.length} subscription(s))`);
    return { ok: true, when: "period_end", periodEnd: stays.day };
  }
  // FIX-32: cancelling inside the free thirty days keeps everything open until the free time's own end date; the plan is
  // left as chosen so "Keep Steward" can restore it. With two, the later end is the one she reads.
  const day = done.map(x => x.day).filter(Boolean).sort().pop() || null;
  await run(`UPDATE orgs SET subscription_status='canceled', trial_ends_at=GREATEST(trial_ends_at, ?::timestamptz),
               grace_until=CASE WHEN GREATEST(trial_ends_at, ?::timestamptz) > NOW() THEN GREATEST(trial_ends_at, ?::timestamptz) ELSE NOW() + INTERVAL '3 days' END
             WHERE id=?`, [day, day, day, orgId]);
  console.log(`[billing] ${orgId} cancelled before a first charge — no charge was ever made (${done.length} subscription(s))`);
  return now({ freeOfCharge: true });
}
module.exports = { cancelAll, PARTLY, NOT };
