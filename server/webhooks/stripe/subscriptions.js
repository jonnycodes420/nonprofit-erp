// server/webhooks/stripe/subscriptions.js · a monthly gift after it starts: a failed charge, a recovery, a change, a
// new card from the bank, a cancel.
//
// SPLIT-7: moved VERBATIM from routes/webhooks.js. Nothing in it changed.
//
// It registers no route: routes/webhooks.js mounts it for what it hands back.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const TL = require("../../donors/timelineLine");   // WIRE-1 rule 2: every act lands on the timeline
const FAILED = require("../../core/cardFailed");   // FIX-86 item 6: a failed card is a task
const OP = require("../../core/onlinePerson");   // FIX-93: the live person this money belongs to
const { plans } = require("../../core/runningPlans");   // FIX-199: a plan somebody stopped or paused stays that way
const { newId } = require("../../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const { afterGifts } = require("../../shared/places");   // FIX-157: no email is waited for in the line of online gifts

function mount(ctx) {
const {
  attachOnlineMembership, donorFacingOrgName, donorFromAddress, donorMailDecision, donorSendOpts, DUNNING_SCHEDULE_DAYS,
  fireWorkflows, invoiceLineInterval, invoiceSubMetadata, invoiceSubscriptionId, logRecoveryEvent,
  logRecurringChange, openSustainerLapseThread, orgToday, orgTz, query,
  recoveryEventAlreadyProcessed, resend, run, SYS_STRIPE, unsubscribeEmailFooterHtml,
} = ctx;
const stripe = require("./reads").quickReads(ctx.stripe);   // FIX-157: ten seconds for an answer
// invoice.payment_failed, invoice.payment_succeeded, customer.subscription.updated,
// payment_method.automatically_updated, customer.subscription.deleted.
// FIX-199: Stripe couldn't be asked whether a plan is still paused, or a change to it is still being answered. Nothing has been
// written, so this message is asked for again (index.js answers 500).
const tellAgain = why => Object.assign(new Error(`asked for again: ${why}`), { tellAgain: true });
// A failed charge that changes nothing: the plan was stopped, or it is paused and the invoice is from before, or Stripe still
// has it paused. One whose pause is over starts again first, and then it is a failure like any other.
async function notAFailure(rs, inv, event) {
  if (rs.status === "canceled") return true;
  if (plans().asking(rs) && ["stop", "pause"].includes(rs.pending_change.action)) throw tellAgain("a change to this plan is being answered");
  if (rs.status === "paused") {
    if (inv.created && rs.paused_at && inv.created * 1000 < new Date(rs.paused_at).getTime()) return true;
    if (!(await pauseIsOver(rs, event))) return true;
  }
  return settledSince(rs, inv, event);
}
// The invoice was voided (a pause does that) or paid before this message arrived. No answer: a plan nobody paused or restarted
// since is taken at the message's word, as always; for another one the message is asked for again.
async function settledSince(rs, inv, event) {
  try { return ["void", "paid"].includes((await stripe.invoices.retrieve(inv.id, {}, { stripeAccount: event.account })).status); }
  catch (e) {
    if (plans().noAnswer(e) && await plans().changedSince(rs.org_id, rs.id, inv.created || 0)) throw tellAgain("Stripe didn't say whether this invoice is still owed");
    return false;
  }
}
async function pauseIsOver(rs, event) {
  const paused = await plans().stillPaused(rs, event.account, stripe);
  if (paused === null) throw tellAgain("Stripe didn't say whether this plan is still paused");
  if (!paused) await plans().startedAgain(rs.org_id, rs.id, SYS_STRIPE);
  return !paused;
}
async function subscriptionEvents(event, res) {

    // ── Recurring gift recovery: failed-payment detection & dunning ────────
    // BUILD-57 §2a (real-Stripe finding): API 2025+ event payloads moved
    // `invoice.subscription` to `invoice.parent.subscription_details.
    // subscription` — the old top-level read made EVERY invoice-keyed handler
    // (the entire failed-card recovery family) a silent no-op on modern
    // events. Normalize both shapes; same for the line's recurring interval
    // (price.recurring moved under pricing on new payloads).
    if (event.type === "invoice.payment_failed") {
      const inv = event.data.object;
      const invSubId = invoiceSubscriptionId(inv);
      const [held] = invSubId ? await query("SELECT * FROM recurring_subscriptions WHERE stripe_subscription_id=?", [invSubId]) : [];
      if (invSubId && !(await recoveryEventAlreadyProcessed(event.id)) && !(held && await notAFailure(held, inv, event))) {
        let subMeta = invoiceSubMetadata(inv);
        if (!subMeta) {
          try {
            const subObj = await stripe.subscriptions.retrieve(invSubId, {}, { stripeAccount: event.account });
            subMeta = subObj.metadata;
          } catch (e) { console.error("[recovery] could not retrieve subscription for payment_failed:", e.message); }
        }

        const resolved = await resolveOrgAndDonorForSubscription(event.account, invSubId, subMeta);
        if (resolved?.donor) {
          const { org, donor } = resolved;
          const amount = inv.amount_due != null ? inv.amount_due / 100 : null;
          const interval = invoiceLineInterval(inv);

          const existingRows = await query("SELECT * FROM recurring_subscriptions WHERE stripe_subscription_id=?", [invSubId]);
          const isNewCycle = !existingRows.length || !["past_due", "recovering"].includes(existingRows[0].status);

          if (!existingRows.length) {
            await run(
              `INSERT INTO recurring_subscriptions
                 (id, org_id, donor_id, stripe_subscription_id, stripe_customer_id, amount, interval, status, failure_count, first_failed_at, last_failed_at, dunning_step, next_dunning_at)
               VALUES (?,?,?,?,?,?,?,'past_due',1,NOW(),NOW(),0,NOW())`,
              [newId("rsub"), org.id, donor.id, invSubId, inv.customer || null, amount, interval]
            );
            await TL.timelineLine({ orgId: org.id, donorId: donor.id,
              note: interval ? `Started giving ${amount != null ? TL.lineMoney(amount) + " " : ""}${TL.intervalWords(interval)}.`
                             : `Started a recurring gift${amount != null ? " of " + TL.lineMoney(amount) : ""}.`,
              actorId: "system:webhooks/stripe", actorName: "Stripe (online plan)",
              key: `recurring_started:${invSubId}`, metadata: { via: "recurring", stripe_subscription_id: invSubId } });
          } else if (isNewCycle) {
            // Previously active or recovered — a genuinely new failure cycle, so restart the dunning cadence from day 0.
            // FIX-199: never a stopped plan, or one paused while this was read. The plan keeps its own amount and interval.
            await run(
              `UPDATE recurring_subscriptions SET
                 status='past_due', failure_count = failure_count + 1,
                 first_failed_at = NOW(), last_failed_at = NOW(),
                 recovered_at = NULL,
                 dunning_step = 0, next_dunning_at = NOW(),
                 amount = COALESCE(amount, ?), interval = COALESCE(interval, ?),
                 stripe_customer_id = COALESCE(?, stripe_customer_id),
                 updated_at = NOW()
               WHERE stripe_subscription_id=? AND status NOT IN ('canceled','paused')`,
              [amount, interval, inv.customer || null, invSubId]
            );
          } else {
            // Already mid-cycle (past_due/recovering) — this is Stripe's own
            // retry of the same invoice, not a new problem. Track it, but
            // don't reset our independent dunning cadence: next_dunning_at is
            // already scheduled relative to the original first_failed_at.
            await run(
              `UPDATE recurring_subscriptions SET
                 failure_count = failure_count + 1, last_failed_at = NOW(),
                 amount = COALESCE(amount, ?), interval = COALESCE(interval, ?),
                 stripe_customer_id = COALESCE(?, stripe_customer_id),
                 updated_at = NOW()
               WHERE stripe_subscription_id=? AND status NOT IN ('canceled','paused')`,
              [amount, interval, inv.customer || null, invSubId]
            );
          }
          await run("UPDATE donors SET stripe_subscription_status='past_due' WHERE id=? AND org_id=?", [donor.id, org.id]);
          await logRecoveryEvent(org.id, donor.id, invSubId, "payment_failed", event.id, { amount, invoiceId: inv.id });
          await FAILED.failed(org.id, invSubId);   // FIX-86 item 6: on Home, in Tasks and on the Calendar, once

          // BUILD-13 workflows — recipe #1 (failed_recurring_recovery). Fire
          // only on a genuinely NEW failure cycle (not each Stripe retry),
          // deduped per subscription cycle. FIX-12 Part 2: the recipe now
          // DRAFTS its note for a person to send, so `sentRecovery` below is
          // never true and the dunning engine's own day-0 email (transactional,
          // carries the card link) always goes. The check stays so a recipe
          // can never cause two day-0 sends if that ever changes.
          if (isNewCycle) {
            try {
              const [subRow] = await query("SELECT * FROM recurring_subscriptions WHERE stripe_subscription_id=?", [invSubId]);
              const result = await fireWorkflows(org.id, "recurring_failed", {
                dedupKey: `failed:${invSubId}:${subRow?.first_failed_at || event.id}`,
                donorId: donor.id, amount, subscriptionRow: subRow,
                entityType: "subscription", entityId: invSubId, mailIn: afterGifts,
              });
              const sentRecovery = result.ran.some(r => r.actions.some(a => a.type === "send_email" && a.template === "recovery"));
              if (sentRecovery && subRow) {
                const next = new Date(new Date(subRow.first_failed_at || Date.now()).getTime() + DUNNING_SCHEDULE_DAYS[1] * 86400000);
                await run("UPDATE recurring_subscriptions SET dunning_step=1, next_dunning_at=? WHERE stripe_subscription_id=?", [next.toISOString(), invSubId]);
              }
            } catch (e) { console.error("[workflow] recurring_failed:", e.message); }
          }
        }
      }
    }

    if (event.type === "invoice.payment_succeeded") {
      const inv = event.data.object;
      const invSubId = invoiceSubscriptionId(inv);
      if (invSubId && !(await recoveryEventAlreadyProcessed(event.id))) {
        let planRows = await query("SELECT * FROM recurring_subscriptions WHERE stripe_subscription_id=?", [invSubId]);
        // FIX-161: a renewal was paid for a plan Steward holds no row of. A first charge's row is checkout's.
        // One put back in the last days is asked about again: this may be the charge that did it, told again.
        const PB = require("../../core/planBack");
        if (inv.billing_reason === "subscription_cycle" && (!planRows.length || await PB.unfinished(planRows[0]))) {
          const [org] = event.account ? await query("SELECT id FROM orgs WHERE stripe_account_id=?", [event.account]) : [];
          const back = org && await PB.putBack({ orgId: org.id, account: event.account, subscriptionId: invSubId, inv, interval: invoiceLineInterval(inv), stripe, who: SYS_STRIPE });
          if (back) planRows = [back.plan];
          // Its gift was saved before the plan was back, so the membership it pays for is made here. Nobody is welcomed for it.
          if (back && back.gift && back.plan.membership_level_id) await attachOnlineMembership({ orgId: org.id, donorId: back.gift.donor_id, levelId: back.plan.membership_level_id, giftId: back.gift.id, welcome: false })
            .catch(e => { throw Object.assign(e, { tellAgain: true }); });
        }
        if (planRows.length && plans().asking(planRows[0]) && planRows[0].pending_change.action === "stop") throw tellAgain("a stop of this plan is being answered");
        // FIX-199: money for a plan somebody stopped. The gift is payment_intent.succeeded's; the plan stays stopped, and staff
        // hear of a payment made after the stop. One made before it, told late, is only a gift.
        if (planRows.length && planRows[0].status === "canceled") {
          const plan = planRows[0], paidAt = inv.status_transitions?.paid_at || event.created;
          if (inv.amount_paid > 0 && plan.canceled_at && paidAt >= Math.floor(new Date(plan.canceled_at).getTime() / 1000) && await plans().stoppedByChoice(plan.org_id, plan.id))
            await FAILED.paidAfterStop(plan.org_id, { key: inv.id, donorId: plan.donor_id, dollars: inv.amount_paid / 100 });
          return;
        }
        const waiting = planRows.length && planRows[0].status === "paused" && !plans().asking(planRows[0]);
        if (waiting && await pauseIsOver(planRows[0], event)) planRows[0].status = "active";
        // FIX-93 review: a canceled plan of somebody she can't see stays as it ended. The payment itself is payment_intent.succeeded's.
        const existingRows = planRows.length && await OP.over(planRows[0].org_id, planRows[0]) ? [] : planRows;
        // BUILD-57 §2a (real-Stripe finding): customer.subscription.updated
        // does NOT fire at creation, so the roster's "next charge" stayed
        // NULL until some later mutation. Every real subscription invoice
        // carries the paid-through period on its line — sync it here, the
        // event that fires on every cycle including the first.
        const paidThrough = inv.lines?.data?.[0]?.period?.end || null;
        // FIX-93 item 3: a plan that was just paid is on a live person, whichever of its two events comes first.
        if (existingRows.length) existingRows[0].donor_id = (await OP.planPerson(existingRows[0].org_id, existingRows[0],
          { email: inv.customer_email, name: inv.customer_name, who: SYS_STRIPE })).id;
        if (existingRows.length && paidThrough) {
          await run("UPDATE recurring_subscriptions SET current_period_end=to_timestamp(?), updated_at=NOW() WHERE id=?",
            [paidThrough, existingRows[0].id]).catch(() => {});
        }
        if (existingRows.length && ["past_due", "recovering"].includes(existingRows[0].status)) {
          const rs = existingRows[0];
          // BUILD-63 Part 3 — the recovery flip is a COMPARE-AND-SWAP. Both
          // invoice.payment_succeeded AND customer.subscription.updated fire on a
          // recovery and are DIFFERENT events (the event.id dedup can't cross
          // them), so an unconditional check-then-update would let BOTH log
          // 'recovered' and BOTH send the donor thank-you under concurrency. The
          // conditional UPDATE … WHERE status IN (past_due,recovering) RETURNING
          // lets exactly one win; the loser gets zero rows and does no side-effects.
          const flipped = await query(
            `UPDATE recurring_subscriptions SET status='recovered', recovered_at=NOW(), next_dunning_at=NULL, updated_at=NOW()
               WHERE id=? AND status IN ('past_due','recovering') RETURNING id`,
            [rs.id]
          );
          if (flipped.length) {
            await FAILED.paidAfterAll(rs.org_id, rs.id);   // FIX-86 item 6
            const orgRows = await query("SELECT id, name, recurring_dunning_enabled FROM orgs WHERE id=?", [rs.org_id]);
            const org = orgRows[0];
            const donorRows = await query("SELECT id, name, email FROM donors WHERE id=? AND org_id=?", [rs.donor_id, rs.org_id]);
            const donor = donorRows[0];
            if (donor) await run("UPDATE donors SET stripe_subscription_status='active' WHERE id=? AND org_id=?", [donor.id, rs.org_id]);
            await logRecoveryEvent(rs.org_id, rs.donor_id, invSubId, "payment_recovered", event.id, {
              amount: inv.amount_paid != null ? inv.amount_paid / 100 : null,
            });
            await logRecurringChange(rs.org_id, rs.id, rs.donor_id, "recovered",
              { newAmount: rs.amount != null ? parseFloat(rs.amount) : null, interval: rs.interval, actor: "system" });
            // A recovered renewal is still a real gift — that's recorded by the
            // existing payment_intent.succeeded handler above (fired separately
            // by Stripe for the invoice's underlying charge), not duplicated here.
            if (org && donor?.email && org.recurring_dunning_enabled !== false) {
              afterGifts(() => sendRecoveredThankYouEmail(org, donor, rs)).catch(e => console.error("[recovery] thank-you failed:", e.message));
            }
          }
        }
      }
    }

    if (event.type === "customer.subscription.updated") {
      const sub = event.data.object;
      if (!(await recoveryEventAlreadyProcessed(event.id))) {
        const existingRows = await query("SELECT * FROM recurring_subscriptions WHERE stripe_subscription_id=?", [sub.id]);
        if (existingRows.length && existingRows[0].status !== "canceled") {   // FIX-199: a stopped plan is never changed by a late message
          const rs = existingRows[0], pending = plans().asking(rs) ? rs.pending_change.action : null;
          // A pause whose day has come. Stripe is asked, because a message can be older than the pause; no answer waits for the job.
          if (rs.status === "paused" && !pending && !sub.pause_collection && await plans().stillPaused(rs, event.account, stripe) === false) await plans().startedAgain(rs.org_id, rs.id, SYS_STRIPE);
          // Stripe's subscription.status is the source of truth for whether
          // billing itself thinks things are healthy; our own status also
          // tracks the dunning lifecycle (recovering/recovered), which Stripe
          // has no concept of. invoice.payment_succeeded above is the primary
          // path for flipping past_due->recovered (and sends the thank-you
          // email) — this is a safety net for the rare case Stripe's own
          // retry resolves things without that event landing first, so it
          // only updates bookkeeping/logs, never re-sends the thank-you.
          if (sub.status === "active" && ["past_due", "recovering"].includes(rs.status) && !["stop", "pause"].includes(pending)) {   // FIX-199: voiding its invoice for a pause isn't a card that worked
            // BUILD-63 Part 3 — COMPARE-AND-SWAP (see the twin in
            // invoice.payment_succeeded). These two DIFFERENT events both fire on
            // a recovery; the atomic conditional flip lets exactly one win, so
            // the movement-log row and the donor thank-you happen once even when
            // both events are processed concurrently on different workers. The
            // old comment "both guard on past_due/recovering, so exactly one can"
            // described the INTENT — the check-then-update didn't enforce it.
            const flipped = await query(
              `UPDATE recurring_subscriptions SET status='recovered', recovered_at=NOW(), next_dunning_at=NULL, updated_at=NOW()
                 WHERE id=? AND status IN ('past_due','recovering') RETURNING id`,
              [rs.id]
            );
            if (flipped.length) {
              await FAILED.paidAfterAll(rs.org_id, rs.id);   // FIX-86 item 6
              await run("UPDATE donors SET stripe_subscription_status='active' WHERE id=? AND org_id=?", [rs.donor_id, rs.org_id]);
              // Record the recurring gift amount so the recovered-dollars figure
              // (GET /impact) stays complete even when recovery lands via this
              // safety-net path (no invoice, so we use the subscription's own
              // tracked amount — the gift that was actually won back).
              await logRecoveryEvent(rs.org_id, rs.donor_id, sub.id, "payment_recovered", event.id, {
                source: "subscription.updated",
                amount: rs.amount != null ? parseFloat(rs.amount) : null,
              });
              await logRecurringChange(rs.org_id, rs.id, rs.donor_id, "recovered",
                { newAmount: rs.amount != null ? parseFloat(rs.amount) : null, interval: rs.interval, actor: "system" });
              try {
                const [orgT] = await query("SELECT id, name, org_slug, recurring_dunning_enabled, recurring_dunning_subject, recurring_dunning_body FROM orgs WHERE id=?", [rs.org_id]);
                const [donorT] = await query("SELECT id, name, email FROM donors WHERE id=? AND org_id=?", [rs.donor_id, rs.org_id]);
                if (orgT && donorT?.email && orgT.recurring_dunning_enabled !== false) {
                  afterGifts(() => sendRecoveredThankYouEmail(orgT, donorT, rs)).catch(e => console.error("[recovery] safety-net thank-you failed:", e.message));
                }
              } catch (e) { console.error("[recovery] safety-net thank-you failed:", e.message); }
            }
          }
          let amount = sub.items?.data?.[0]?.price?.unit_amount != null ? sub.items.data[0].price.unit_amount / 100
            : sub.items?.data?.[0]?.pricing?.unit_amount != null ? sub.items.data[0].pricing.unit_amount / 100 : null;
          // FIX-199: while a new amount is being answered, or when a person set one at or after this message, Stripe's word now counts.
          if (amount != null && (pending === "amount" || (rs.amount != null && Math.abs(amount - parseFloat(rs.amount)) >= 0.005 && await plans().amountSetSince(rs.org_id, rs.id, event.created - 5)))) {
            const now = pending ? null : await plans().read(sub.id, event.account, stripe).then(plans().priceOf, () => null);
            amount = now && now.price.unit_amount != null ? now.price.unit_amount / 100 : null;
          }
          if (amount != null) {
            // BUILD-57 — an amount that actually MOVED here changed outside
            // Steward's own paths (those sync rs.amount before this event
            // lands, so old == new and nothing is double-logged).
            const oldAmount = rs.amount != null ? parseFloat(rs.amount) : null;
            if (oldAmount != null && Math.abs(amount - oldAmount) >= 0.005) {
              await logRecurringChange(rs.org_id, rs.id, rs.donor_id,
                amount > oldAmount ? "amount_up" : "amount_down",
                { oldAmount, newAmount: amount, interval: rs.interval, actor: "system" });
            }
            await run("UPDATE recurring_subscriptions SET amount=?, updated_at=NOW() WHERE id=?", [amount, rs.id]);
          }
          // BUILD-57 — sync the roster's "next charge" from Stripe's own
          // current_period_end (this event fires on every renewal cycle).
          // API 2025+ moved it from the subscription onto its ITEMS.
          const cpe = sub.current_period_end || sub.items?.data?.[0]?.current_period_end || null;
          if (cpe) {
            await run("UPDATE recurring_subscriptions SET current_period_end=to_timestamp(?), updated_at=NOW() WHERE id=?",
              [cpe, rs.id]).catch(() => {});
          }
        }
      }
    }

    // ── THE NETWORK FIXED THE CARD BY ITSELF (2026-09-11) ───────────────────
    // Stripe's Card Account Updater silently replaces an expired or reissued
    // card at the network, and `payment_method.automatically_updated` is how it
    // says so. Without listening for it, the expiry sweep above would email
    // donors whose card was never going to fail — which is worse than not
    // emailing, because it invents a problem and asks them to fix it.
    //
    // So: store the new details, and CLEAR the expiry notice stamp. Clearing is
    // the point. The stamp is keyed to an expiry period; the card now has a new
    // one, and if that one ever approaches the donor should hear about it.
    if (event.type === "payment_method.automatically_updated") {
      const pm = event.data.object;
      const card = pm && pm.card ? pm.card : null;
      if (pm && pm.id && !(await recoveryEventAlreadyProcessed(event.id))) {
        const affected = await query(
          `UPDATE recurring_subscriptions
              SET card_brand=?, card_last4=?, card_exp_month=?, card_exp_year=?,
                  card_checked_at=NOW(), card_expiry_notified_for=NULL, updated_at=NOW()
            WHERE card_payment_method_id=? RETURNING id, org_id, donor_id, stripe_subscription_id`,
          [card ? card.brand : null, card ? card.last4 : null,
           card ? card.exp_month : null, card ? card.exp_year : null, pm.id]);
        // PARITY-4 Part 1: the exp is written the way a card shows it (09/29),
        // and the donor's timeline says what happened, so the update is seen
        // where staff look and not only counted.
        const exp = card && card.exp_month && card.exp_year
          ? `${String(card.exp_month).padStart(2, "0")}/${String(card.exp_year).slice(-2)}` : null;
        for (const rs of affected) {
          await logRecoveryEvent(rs.org_id, rs.donor_id, rs.stripe_subscription_id, "card_auto_updated", event.id,
            { last4: card ? card.last4 : null, exp });
          if (rs.donor_id) {
            await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name) VALUES (?,?,?,?,?,?,?,?)",
              [newId("int"), rs.org_id, rs.donor_id, "note",
               `Card updated by the bank${card && card.last4 ? `, ends ${card.last4}` : ""}${exp ? `, exp ${exp}` : ""}. Their monthly gift carries on with no action needed.`,
               orgToday(await orgTz(rs.org_id)), SYS_STRIPE.id, SYS_STRIPE.name]);   // ORG_TZ_SEAM_OK
          }
        }
        if (affected.length) console.log(`[card-expiry] network updated ${pm.id} → ${affected.length} subscription(s); expiry notice cleared`);
      }
    }

    if (event.type === "customer.subscription.deleted") {
      const sub = event.data.object;
      if (!(await recoveryEventAlreadyProcessed(event.id))) {
        const existingRows = await query("SELECT * FROM recurring_subscriptions WHERE stripe_subscription_id=?", [sub.id]);
        if (existingRows.length) {
          const rs = existingRows[0];
          // FIX-199: a stop saved here, or still being answered, is its own loss and keeps its own day. Told first or told
          // twice, the end of a plan is one loss.
          const ended = await plans().endedInStripe(rs.org_id, rs.id, { ...SYS_STRIPE, kind: "system" });
          await logRecoveryEvent(rs.org_id, rs.donor_id, sub.id, "subscription_canceled", event.id, {});
          // BUILD-57 — the churn SPLIT: a subscription that died while past_due/recovering was lost to a failed card
          // (involuntary); one deleted from 'active'/'paused' was a choice made outside Steward (voluntary).
          // An INVOLUNTARY loss gets a human too. This is the second caller
          // and it is not redundant: an org with recurring_dunning_enabled
          // off never runs a cadence to exhaust, so without this branch its
          // failed sustainers would die with nobody told. One open thread per
          // donor means the two callers can never stack.
          if (ended && ended.kind === "canceled_involuntary") {
            await openSustainerLapseThread(rs.org_id, rs.donor_id, {
              amount: rs.amount != null ? parseFloat(rs.amount) : null, interval: rs.interval, reason: "canceled_involuntary" });
          }
        } else if (event.account) {
          // No health record ever existed (subscription never failed a
          // payment before being canceled) — still mirror the donor-level
          // status so the UI doesn't show a stale "active" subscription.
          const orgRows = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [event.account]);
          if (orgRows.length) {
            await run("UPDATE donors SET stripe_subscription_status='canceled' WHERE org_id=? AND stripe_subscription_id=?", [orgRows[0].id, sub.id]);
          }
        }
      }
    }
}

// Finds the org + donor for a Connect subscription/invoice event. Primary
// match is donors.stripe_subscription_id (set at subscription creation, see
// checkout.session.completed below); falls back to the donor_email carried
// in the subscription's own metadata for the edge case where a subscription's
// first-ever webhook is itself the failure (e.g. a pre-existing subscription
// from before this feature shipped, whose donor row was never linked).
async function resolveOrgAndDonorForSubscription(accountId, stripeSubscriptionId, subscriptionMetadata) {
  if (!accountId) return null;
  const orgRows = await query(
    "SELECT id, name, org_slug, recurring_dunning_enabled, recurring_dunning_subject, recurring_dunning_body FROM orgs WHERE stripe_account_id=?",
    [accountId]
  );
  if (!orgRows.length) return null;
  const org = orgRows[0];

  // FIX-93: the plan's own row first. A failing card on somebody in the Trash is still a running plan she has to see, so
  // the plan goes to a live person here as it does when it is paid (server/core/onlinePerson.js).
  const md = subscriptionMetadata || {}, asked = { email: md.donor_email, name: md.donor_name, who: SYS_STRIPE };
  const person = async id => (await query("SELECT id, name, email FROM donors WHERE id=? AND org_id=?", [id, org.id]))[0] || null;
  const plan = await OP.planOf(org.id, stripeSubscriptionId);
  if (plan && await OP.over(org.id, plan)) return { org, donor: null };   // canceled, and nobody she can see: nothing comes back to life
  if (plan) return { org, donor: await person((await OP.planPerson(org.id, plan, asked)).id) };
  const [linked] = await query("SELECT id, stripe_subscription_status FROM donors WHERE org_id=? AND stripe_subscription_id=? ORDER BY (deleted_at IS NULL AND erased_at IS NULL) DESC, created_at LIMIT 1", [org.id, stripeSubscriptionId]);
  const own = linked ? await OP.planOwner(org.id, linked.id) : null;
  if (own && own.live) return { org, donor: await person(own.live.id) };
  if (own && linked.stripe_subscription_status === "canceled") return { org, donor: null };
  const email = (own && own.email) || md.donor_email;
  if (!email) return { org, donor: null };
  return { org, donor: await person((await OP.personFor(org.id, { email, name: (own && own.name) || md.donor_name, ownId: own && own.trashed ? linked.id : null, who: SYS_STRIPE })).id) };
}

// Short "you're all set" note — a warm confirmation, not another ask.
// TRANSACTIONAL (W-4): rides the same policy as dunning.
async function sendRecoveredThankYouEmail(org, donor, subscriptionRow) {
  const decision = await donorMailDecision("recovered_thankyou", donor.email, org.id, { donorId: donor.id });
  if (!decision.send) return;
  const dfName = await donorFacingOrgName(org.id, org.name); // W-2 white-label
  const hi = String((await import("../../../shared/greeting.js")).greetingLine(donor, { word: "Hi" }))   // POLISH-4: the one opening line
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const amountStr = subscriptionRow.amount != null ? `$${Number(subscriptionRow.amount).toLocaleString()}` : "your";
  const subject = "You're all set, thank you!";
  const bodyHtml = `<p>${hi}</p>
<p>Great news, your card on file worked, and your ${amountStr} gift to ${dfName} went through. Your recurring support is active again, and we're so grateful for it.</p>
<p>Thank you for sticking with us.</p>
<p>With gratitude,<br/>${dfName}</p>`
    + await unsubscribeEmailFooterHtml(donor.email, org.id, "campaign");
  const smtpFrom = await donorFromAddress(org.id); // BUILD-64: the org's name in the inbox
  if (process.env.RESEND_API_KEY) {
    try {
      const { error: sendErr } = await resend.emails.send({
        ...(await donorSendOpts(org.id, donor.email, "campaign")),
        to: donor.email, subject, html: bodyHtml,
        _stewardKind: "recovered_thankyou", _stewardWhat: "Card-worked thank-you", _stewardDonorId: donor.id || null,   // SEND-GATE-2: its own switch
      });
      if (sendErr) console.error("[dunning] recovered-email send error:", sendErr.message);
    } catch (e) { console.error("[dunning] recovered-email resend error:", e.message); }
  }
}
return { subscriptionEvents };
}

module.exports = {
  mount,
};
