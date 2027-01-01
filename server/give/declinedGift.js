// server/give/declinedGift.js · MONEY-3 item 1. EVERY ATTEMPT TO GIVE LEAVES A RECORD A PERSON CAN FOLLOW UP ON.
//
// Fleet (8 to 9 Dec): "A monthly $10 gift attempted with the declined test card produced Stripe's 'Your card was
// declined' and Steward recorded no donor, no gift, no failed plan, no task, no notification, and no audit row."
//
// What Stripe sends when a card is declined on Checkout (read from Stripe test mode on staging, 9 Dec): ONE
// `payment_intent.payment_failed` (and a `charge.failed`), whose metadata is EMPTY for a monthly gift (Checkout
// puts the form's metadata on the subscription, which a declined card never creates), with no invoice and no
// checkout-session event. The session is found from the PaymentIntent (`checkout.sessions.list({ payment_intent })`),
// and it carries the form's metadata (org, email, name, frequency, page). A one-time gift's PaymentIntent carries
// the metadata itself. A failed PaymentIntent that belongs to no Checkout session (a renewal of a running plan) is
// not this module's: invoice.payment_failed and the dunning engine own it.
//
// What is written, once per PaymentIntent however often Stripe says it failed:
//   · the person, found by email or created, through the one person record (`donors`), under the same per-email
//     advisory lock the gift handlers take, then the one after-change step;
//   · the attempt: the gift_starts row the form wrote before Stripe was asked (written here if it is missing),
//     marked declined with the reason and a count. gift_starts is never read by a total, so it never counts;
//   · for a monthly or yearly gift, a failed plan: recurring_subscriptions with status 'incomplete' (Stripe's word for
//     a plan whose first payment failed). It is not running (shared/numbers/recurringPlans.js), the donor portal
//     never shows it, and staff actions refuse it in a sentence (planNeverStarted below);
//   · one task, "Their card was declined on Dec 9, 2026. Reach out?", on the person, carrying the start
//     (tasks.gift_start_id), so the unfinished-gift sweep does not open a second one;
//   · one timeline line, and one audit row with a `system:` actor (no person signed in to a webhook).
// The donor is NEVER emailed by Steward about it: nothing here sends. Reaching out is a person's decision.
//
// When the same Checkout then succeeds (the donor tried another card), the gift arrives by the normal path and
// `gaveAfterDecline` closes the loop: the task is done ("They gave after all"), the failed plan ends.
"use strict";
const { query, run, withAdvisoryLock } = require("../../db");
const { newId } = require("../shared/newId");
const SIG = require("../core/signals");   // SIGNALS-1
const M = require("../../middleware/auditTrail");
const TL = require("../donors/timelineLine");
const { orgToday, formatCivil } = require("../../shared/numbers/orgTime");
const AC = require("../effects/afterChange");
const { startOf, proposalToken, giftLock, SAME_GIVER } = require("./startOf");   // FIX-289

const ACTOR = { id: "system:stripe-webhook", name: "Stripe (online)" };

// Stripe's decline codes in the words a person would use. Anything else reads "declined".
const REASONS = {
  insufficient_funds: "not enough money on the card", expired_card: "the card has expired",
  incorrect_cvc: "the security code was wrong", incorrect_number: "the card number was wrong",
  lost_card: "the card was reported lost", stolen_card: "the card was reported stolen",
  card_velocity_exceeded: "the card's limit was reached", do_not_honor: "the bank refused it",
  processing_error: "the bank had a processing error", authentication_required: "the bank asked for a check the donor didn't finish",
};
function reasonWords(err) {
  const e = err || {};
  return REASONS[e.decline_code] || REASONS[e.code] || "the card was declined";
}

// A plan that never started: what a staff action on it says instead of calling Stripe.
const NEVER_STARTED = "This plan never started: the first card payment was declined, so there is nothing in Stripe to change. Reach out to the donor, or record a gift if they give another way.";
function planNeverStarted(sub) { return !!sub && sub.status === "incomplete"; }

const usd = n => TL.lineMoney(n);
const PURCHASE_KEYS = ["event_level_id", "membership_level_id", "auction_item_id", "auction_bid_id"];

// The checkout behind a PaymentIntent: its metadata and mode, or null when the PI belongs to no Checkout.
async function checkoutOf(stripe, pi, account) {
  const own = pi.metadata || {};
  let session = null;
  if (stripe && account) {
    try {
      const list = await stripe.checkout.sessions.list({ payment_intent: pi.id, limit: 1 }, { stripeAccount: account });
      session = (list && list.data && list.data[0]) || null;
    } catch (e) { console.error("[declined] could not find the checkout for", pi.id, e.message); }
  }
  if (!session && !own.org_id) return null;
  return {
    sessionId: session ? session.id : null,
    mode: session ? session.mode : "payment",
    unpaid: !!session && session.status === "complete" && session.payment_status !== "paid",   // paid by bank: the page completes first, and can be refused days later
    md: { ...own, ...((session && session.metadata) || {}) },
    email: (session && (session.customer_email || (session.customer_details || {}).email)) || null,
  };
}

// The person, by email, or a new one. The same lock key the gift handlers take for this email.
// FIX-93: by the one finder every online door uses, so an underscore in an address matches only itself.
const personFor = (orgId, email, name, who = ACTOR) => require("../core/onlinePerson").personFor(orgId, { email, name, who });

// payment_intent.payment_failed. `deps`: { stripe }. Never throws: a decline is never lost to an error,
// and Stripe is not asked to retry an event whose writes went through.
async function recordDeclinedAttempt(event, deps = {}) {
  const pi = (event && event.data && event.data.object) || {};
  if (pi.object && pi.object !== "payment_intent") return { skipped: "not_a_payment_intent" };
  const account = event.account || null;
  const [org] = account ? await query("SELECT id, timezone FROM orgs WHERE stripe_account_id=?", [account]) : [];
  if (!org) return { skipped: "no_org" };
  const co = await checkoutOf(deps.stripe, pi, account);
  if (!co) return { skipped: "not_a_checkout" };
  const md = co.md;
  if (md.org_id && md.org_id !== org.id) return { skipped: "other_org" };
  if (PURCHASE_KEYS.some(k => md[k])) return { skipped: "purchase" };
  const billing = ((pi.last_payment_error || {}).payment_method || {}).billing_details || {};
  const email = String(md.donor_email || co.email || pi.receipt_email || billing.email || "").trim();
  if (!email) return { skipped: "no_email" };
  const name = String(md.donor_name || billing.name || "").trim();
  const amount = pi.amount != null ? pi.amount / 100 : null;
  const recurring = co.mode === "subscription";
  const frequency = md.frequency || (recurring ? "monthly" : "one-time");
  const interval = /annual|year/i.test(frequency) ? "year" : "month";
  const reason = reasonWords(pi.last_payment_error);

  return withAdvisoryLock(giftLock(org.id, md, pi.id), async () => {
    // The attempt: the form's own start (by session), else one already marked for this PI, else a new one.
    // FIX-289: or the one the payment page itself names, when the record holds a newer page or Stripe can't say which page.
    const its = await startOf(org.id, { sessionId: co.sessionId, paymentIntentId: pi.id, md });
    let start = its.start;
    if (its.over) return { skipped: its.over };   // erased since, or a proposed gift finished on another page: nobody is written back
    // They gave: an older page's decline, or one from before they paid that Stripe tells late, changes nothing. A bank payment
    // refused after its page completed is no gift after all, so that one is recorded, whatever this record was told before.
    const gave = !!start && start.closed_reason === "gave", refused = gave && co.unpaid;
    if (gave && !refused && start.decline_event_id !== event.id && (its.older || event.created * 1000 <= new Date(start.closed_at).getTime())) return { skipped: "gave_already", startId: start.id };
    if (start && start.decline_event_id === event.id) return { repeat: true, startId: start.id };   // the same event, redelivered
    if (start && !refused && start.declined_at && start.payment_intent_id === pi.id) {
      // Another declined try on the same Checkout: count it, nothing new for a person to do.
      await run("UPDATE gift_starts SET decline_count = decline_count + 1, decline_event_id=?, decline_reason=? WHERE id=?", [event.id, reason, start.id]);
      return { again: true, startId: start.id };
    }
    // This payment was already counted on this record, and another page's decline came after it: Stripe is saying it again.
    if (start && !refused && start.declined_at && await TL.lineFor(org.id, start.donor_id, `declined:${pi.id}`))
      return { repeat: true, startId: start.id };
    const person = await personFor(org.id, email, name);
    const today = orgToday(org);
    if (!start) {
      const [first, ...rest] = name.split(/\s+/);
      const id = newId("gs"), form = await require("./finishLink").formOf(org.id, md);
      await run(`INSERT INTO gift_starts (id, org_id, start_token, checkout_session_id, giving_page_id, form_name, form_path, amount, frequency, email, first_name, last_name,
                                          started_at, created_by, created_by_name, picked_amount, picked_fund_id, picked_cover_fee)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,to_timestamp(?),?,?,?,?,?)
                 ON CONFLICT (org_id, start_token) WHERE start_token IS NOT NULL DO NOTHING`,   // its other page closed at this moment and wrote it (pageClosed.js)
        [id, org.id, proposalToken(md), co.sessionId, md.giving_page_id || null, form.name, form.path, amount, frequency, email, first || null, rest.join(" ") || null,
         pi.created || Math.floor(Date.now() / 1000), ACTOR.id, ACTOR.name,
         ...require("./finishLink").pickedOn(md, pi.amount)]);
      [start] = await query("SELECT * FROM gift_starts WHERE org_id=? AND (id=? OR start_token=?)", [org.id, id, proposalToken(md)]);
    }
    let planId = null;
    if (recurring) {
      [{ id: planId }] = await query(`INSERT INTO recurring_subscriptions (id, org_id, donor_id, stripe_subscription_id, stripe_customer_id, amount, interval,
                                                      status, failure_count, first_failed_at, last_failed_at, fund_id)
                 VALUES (?,?,?,?,?,?,?,'incomplete',1,NOW(),NOW(),?) ON CONFLICT (stripe_subscription_id)
                 DO UPDATE SET status='incomplete', canceled_at=NULL, last_failed_at=NOW(), updated_at=NOW() RETURNING id`,   // the same payment, declined, then paid by bank and refused
        [newId("rsub"), org.id, person.id, `declined_${pi.id}`, pi.customer || null, amount, interval, await require("../core/keptFund").keptFund(query, org.id, md.fund_id || null)]);   // FIX-170
    }
    // FIX-289: one gift, one plan that never started. An earlier page's is over once this one takes its place on the record.
    if (start.declined_plan_id && start.declined_plan_id !== planId) await endNeverStarted(org.id, start.declined_plan_id);
    await SIG.together(async () => { await run(`UPDATE gift_starts SET declined_at=NOW(), decline_reason=?, decline_count=1, decline_event_id=?, payment_intent_id=?,
                                      donor_id=?, declined_plan_id=?, closed_at = CASE WHEN closed_gift_id IS NULL THEN NULL ELSE closed_at END,
                                      closed_reason = CASE WHEN closed_gift_id IS NULL THEN NULL ELSE closed_reason END,
                                      gave_after_decline_at = CASE WHEN closed_gift_id IS NULL THEN NULL ELSE gave_after_decline_at END WHERE id=?`,
      [reason, event.id, pi.id, person.id, planId, start.id]);
      await SIG.tell(org.id, "recurring.failed", start.id, ACTOR, { key: event.id }); });   // Stripe telling it again is the same one

    const dateWords = formatCivil(today);
    const [owner] = await query("SELECT assigned_to, assigned_to_name FROM donors WHERE id=?", [person.id]);
    const taskId = newId("t");
    await run(`INSERT INTO tasks (id, org_id, title, due, priority, type, done, donor_id, assigned_to, assigned_to_name, notes, updated_at,
                                  created_by, created_by_name, gift_start_id)
               VALUES (?,?,?,?,'high','call',0,?,?,?,?,NOW(),?,?,?)
               ON CONFLICT (org_id, gift_start_id) WHERE gift_start_id IS NOT NULL
               DO UPDATE SET title=EXCLUDED.title, priority='high', type='call', notes=EXCLUDED.notes, done=0, completed_at=NULL, completed_by_name=NULL, outcome=NULL, voided_at=NULL, voided_reason=NULL, updated_at=NOW()`,
      [taskId, org.id, `Their card was declined on ${dateWords}. Reach out?`, today, person.id,
       (owner && owner.assigned_to) || null, (owner && owner.assigned_to_name) || null,
       `${usd(amount)}${recurring ? ` ${TL.intervalWords(interval)}` : ""} online gift, not taken: ${reason}. Stripe told the donor their card was declined. Steward has not emailed them.`,
       ACTOR.id, ACTOR.name, start.id]);

    const what = `${usd(amount)}${recurring ? ` ${TL.intervalWords(interval)}` : ""} gift`;
    await TL.timelineLine({ orgId: org.id, donorId: person.id, note: `Tried to give ${what} online; ${reason}. No gift was taken.`,
      actorId: ACTOR.id, actorName: ACTOR.name, key: `declined:${pi.id}${refused ? ":refused" : ""}`, metadata: { via: "stripe", payment_intent: pi.id, gift_start_id: start.id } });
    try {
      await M.insertAuditRow({
        orgId: org.id, actorId: ACTOR.id, actorName: ACTOR.name, actorKind: "system",
        action: "declined", entityType: "donor", entityId: person.id, entityLabel: name || email,
        changes: { amount, frequency, reason, payment_intent: pi.id, gift_start_id: start.id, plan_id: planId, person_created: person.created },
        before: null, after: null,
        summary: `A ${what} was declined (${reason}). No gift was recorded; a follow-up task was opened.${person.created ? " Their record was created from the attempt." : ""}`,
        recordCount: 1, method: null, path: null, status: null, ip: null,
      });
    } catch (e) { console.error("[declined] audit row:", e.message); }
    await AC.afterChange(org.id, [person.id], { door: "stripe_webhook" }).catch(e => console.error("[declined] after-change:", e.message));
    return { recorded: true, startId: start.id, donorId: person.id, planId, taskId, created: person.created };
  }).catch(e => { console.error("[declined] not recorded:", e.message); return { error: e.message }; });
}

const endNeverStarted = (orgId, planId) => run(`UPDATE recurring_subscriptions SET status='incomplete_expired', canceled_at=NOW(), updated_at=NOW()
                                                 WHERE id=? AND org_id=? AND status='incomplete'`, [planId, orgId]);

// The same Checkout went through after a decline (the donor tried another card): the task is done by the gift,
// and the failed plan ends (the real one is written by the normal path). Never throws.
// `event`: checkout.session.completed or payment_intent.succeeded.
async function gaveAfterDecline(event) {
  const o = (event && event.data && event.data.object) || {};
  const sessionId = o.object === "checkout.session" ? o.id : null;
  const paymentIntentId = o.object === "payment_intent" ? o.id : (typeof o.payment_intent === "string" ? o.payment_intent : null);
  if (!event || !event.account || (!sessionId && !paymentIntentId)) return { changed: 0 };
  try {
    const [org] = await query("SELECT id FROM orgs WHERE stripe_account_id=?", [event.account]);
    if (!org) return { changed: 0 };
    const orgId = org.id, md = o.metadata || {};
    // FIX-289: or paid on an older payment page of the same gift, which names the record itself.
    const its = [sessionId || "", paymentIntentId || "", md.gift_start_id || "", md.donor_email || "", proposalToken(md) || ""];
    return await withAdvisoryLock(giftLock(orgId, md, paymentIntentId || sessionId), async () => {
      // FIX-70 item 6: the donor finished this very checkout, so its start leaves "Started, not finished" now, whatever
      // address they paid with. closed_gift_id stays empty until the gift is written (handlers/giftStarts.js).
      await run(`UPDATE gift_starts s SET closed_at = NOW(), closed_reason = 'gave',
                        payment_intent_id = COALESCE(s.payment_intent_id, CASE WHEN EXISTS (SELECT 1 FROM gift_starts o WHERE o.org_id = s.org_id AND o.payment_intent_id = ?) THEN NULL ELSE ? END)
                  WHERE s.org_id = ? AND s.closed_at IS NULL AND (s.checkout_session_id = ? OR s.payment_intent_id = ? OR (s.id = ? AND ${SAME_GIVER}) OR s.start_token = ?)`,
        [paymentIntentId, paymentIntentId, orgId, ...its]);
      const starts = await query(
        `UPDATE gift_starts SET gave_after_decline_at = NOW()
          WHERE org_id=? AND declined_at IS NOT NULL AND gave_after_decline_at IS NULL
            AND (checkout_session_id = ? OR payment_intent_id = ? OR (id = ? AND ${SAME_GIVER}) OR start_token = ?) RETURNING id, declined_plan_id`,
        [orgId, ...its]);
      for (const s of starts) {
        await run(`UPDATE tasks SET done=1, completed_at=NOW(), completed_by_name=?, outcome='gave', updated_at=NOW()
                    WHERE org_id=? AND gift_start_id=? AND done=0 AND voided_at IS NULL`, ["They gave after all", orgId, s.id]);
        if (s.declined_plan_id) await endNeverStarted(orgId, s.declined_plan_id);
      }
      return { changed: starts.length };
    });
  } catch (e) { console.error("[declined] gave after:", e.message); return { changed: 0, error: e.message }; }
}

// The one call routes/webhooks.js makes: a declined first payment is recorded; a later success on the same checkout closes it.
const closesDecline = event => event.type === "checkout.session.completed" || event.type === "payment_intent.succeeded";
async function onEvent(event, { stripe } = {}) {
  if (event.type === "payment_intent.payment_failed") return recordDeclinedAttempt(event, { stripe });
  if (closesDecline(event)) return gaveAfterDecline(event);
}

module.exports = { pageClosed: require("./pageClosed").pageClosed, personFor, onEvent, closesDecline, recordDeclinedAttempt, gaveAfterDecline, planNeverStarted, NEVER_STARTED, reasonWords, ACTOR };
