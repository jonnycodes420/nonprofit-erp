// server/webhooks/stripe/gifts.js · a card payment that went through (payment_intent.succeeded) becomes a
// gift, with what the form asked (tribute, employer, answers).
//
// SPLIT-7: moved VERBATIM from routes/webhooks.js. Nothing in it changed.
//
// It registers no route: routes/webhooks.js mounts it for what it hands back.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const AC = require("../../events/auctionCore");   // PARITY-2 Part 4: who won, and the split
const AP = require("../../core/itemPaid");   // FIX-231: whether it is paid
const { newId } = require("../../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const OP = require("../../core/onlinePerson");   // FIX-93: the live person this money belongs to
const PB = require("../../core/planBack");   // FIX-161
const { afterGifts } = require("../../shared/places");   // FIX-157: the receipt and the gift alert take turns
const { saidNobody } = require("./reads");
const { payerOf } = require("./linkPayer");   // FIX-323
const { atTheGate } = require("../../connections/giftGate");   // FIX-139

function mount(ctx) {
const {
  attachOnlineMembership, bumpFormEvent, checkGiftExtras, donorByNameOrCreate, EV_READY, fireWorkflows,
  GC_READY, invoiceSubscriptionId, issueGiftReceipt, linkEmailToAccounts, MB_READY, money, orgToday,
  orgTz, query, recordAutoMove, recordGift, registerForEvent, run, sameGift, SYS_STRIPE,
  withAdvisoryLock, writeGiftExtras,
} = ctx;
const stripe = require("./reads").quickReads(ctx.stripe);   // FIX-157: ten seconds for an answer
// server.js loads this ESM module at boot; the code below reads it only after
// awaiting the same promise, so this module keeps its own binding, set from it.
let GC = null;
GC_READY.then(m => { GC = m; });

// ── GIVE-2 §5 — WHAT THE PROCESSOR ACTUALLY TOOK, AND HOW ──────
// The cover-the-fee box asks for what the org's CONFIGURED rate
// says. This is what happened: the charge's own balance
// transaction, which is the number on the org's Stripe payout and
// therefore the only one a bookkeeper can reconcile against.
//
// Two facts come out of the same read, and they are both wrong
// today without it:
//   · THE FEE. `processor_fee_amount` was 0 on every online gift,
//     so "received" equalled "charged" on every screen that showed
//     both.
//   · THE METHOD. `paymentMethod: "Card"` was hard-coded, so an
//     ACH gift was recorded as a card gift — in the gift's own
//     method column, which the deposit sheet and every method
//     breakdown read.
//
// IT MAY NOT COST THE DONATION. A Stripe read that fails leaves the
// fee unstated (source NULL, which `giftFooting` shows as "not yet
// known" rather than zero) and the method at its old default, and
// the gift is still written. An outage in a reporting detail is not
// allowed to turn a completed payment into a 500.
async function chargeFacts(pi, accountId) {
  let feeAmount = 0, feeSource = null, methodLabel = "Card", allBack = false;
  try {
    const chargeId = pi.latest_charge
      || (Array.isArray(pi.charges?.data) && pi.charges.data[0]?.id)
      || null;
    if (chargeId && accountId) {
      const ch = await stripe.charges.retrieve(
        chargeId, { expand: ["balance_transaction"] }, { stripeAccount: accountId });
      allBack = !!ch && ch.amount > 0 && ch.amount_refunded >= ch.amount;
      const bt = ch && typeof ch.balance_transaction === "object" ? ch.balance_transaction : null;
      // `bt.fee` is ALREADY an integer number of cents — it is
      // Stripe's own representation, and this is the one place in the
      // codebase that has no rounding decision to make. A value that
      // is not a whole number of cents is not a fee Stripe sent, so it
      // is refused rather than rounded into one.
      if (bt && Number.isInteger(bt.fee) && bt.fee >= 0) {
        feeAmount = bt.fee / 100;
        feeSource = "stripe_balance_transaction";
      }
      // Stripe's own type string, turned into the words the rest of
      // the product already uses for a method. `us_bank_account` is
      // the one that matters: it is the ACH debit this build turned on.
      const t = String(ch?.payment_method_details?.type || "");
      const wallet = String(ch?.payment_method_details?.card?.wallet?.type || "");
      methodLabel =
        t === "us_bank_account" ? "Bank transfer (ACH)"
        : t === "paypal" ? "PayPal"
        : t === "link" ? "Card"
        : wallet === "apple_pay" ? "Card (Apple Pay)"
        : wallet === "google_pay" ? "Card (Google Pay)"
        : t === "card" || !t ? "Card"
        : "Card";
    }
  } catch (e) {
    console.error(`[stripe] could not read the fee on ${pi.id}:`, e.message);
  }
  return { feeAmount, feeSource, methodLabel, allBack };
}

// payment_intent.succeeded. It answers the webhook itself (and returns truthy) for a
// redelivery and for a second payment on one auction item; index.js then stops, as
// the one handler's own return did.
// FIX-139: what Stripe has to say is read first; then the question and the gift are one turn at the gate (giftGate.js).
async function giftEvents(event, res, atGate) {
    if (event.type === "payment_intent.succeeded") {
      const pi = event.data.object;
      // `email`/`donorName` are `let` because the BUILD-62 fallback below can
      // fill them from Stripe's own customer object when a subscription
      // charge's PI carries neither (invoice-generated PIs are empty).
      let email = pi.receipt_email || pi.metadata?.donor_email;
      const amount = pi.amount_received / 100;
      const accountId = event.account;
      let campaignId = pi.metadata?.campaign_id || null;
      let givingPageId = pi.metadata?.giving_page_id || null;
      // BUILD-55 — the donor's chosen designation (/donate stamps fund_id into
      // the charge metadata; it previously never reached the gift row, so every
      // online gift landed undesignated and the ledger stamp routed to the org's
      // first unrestricted fund regardless of what the donor picked).
      let fundId = pi.metadata?.fund_id || null;
      const peerFundraiserId = pi.metadata?.peer_fundraiser_id || null;
      let donorName = pi.metadata?.donor_name || "";
      // Donor-covers-fees (attribution FIX): the charged total IS the gift
      // (receipt/ledger/donor totals record it), but the cover portion is
      // remembered so campaign/page goal progress can count what the donor
      // intended for the mission (amount − cover_fee_amount). Server-derived
      // at /donate; here we just read back our own metadata.
      let coverFeeAmount = 0;
      if (pi.metadata?.cover_fees === "true" && pi.metadata?.base_amount_cents) {
        const base = parseInt(pi.metadata.base_amount_cents, 10);
        if (Number.isFinite(base) && base > 0 && amount > base / 100) coverFeeAmount = amount - base / 100;
      }

      // BUILD-57 §2a — REAL-STRIPE FIX. A subscription charge's PI is
      // INVOICE-generated: it carries no receipt_email and no metadata (those
      // ride the checkout session / one-time payment_intent_data only). The
      // old `email &&` guard silently skipped the whole gift path for every
      // real recurring charge — first and renewal alike — while the mock
      // fixtures always stamped an email onto the PI, so three builds of
      // recurring plumbing proved a path real Stripe never takes. When the
      // email is absent, resolve the DONOR through the invoice's
      // subscription → recurring_subscriptions row instead.
      let subResolvedDonorId = null, resolvedPlan = null, known = null;   // FIX-93: the plan it was read from. FIX-161: the record that names it
      let unanswered = null;   // FIX-157: a lookup that failed, which is not the same as nobody
      let invoiceSub;   // the subscription behind the charge's invoice, once Stripe has said
      if (!email && accountId && (pi.invoice || pi.customer)) {
        try {
          const orgRow0 = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
          if (orgRow0.length) {
            if (pi.invoice) {
              const invObj = await stripe.invoices.retrieve(pi.invoice, {}, { stripeAccount: accountId });
              const invSub = invoiceSub = invoiceSubscriptionId(invObj) || null;
              if (invSub) {
                const rsRows0 = await query(
                  "SELECT id, donor_id FROM recurring_subscriptions WHERE stripe_subscription_id=$1 AND org_id=$2",
                  [invSub, orgRow0[0].id]);
                if (rsRows0.length) { resolvedPlan = rsRows0[0]; subResolvedDonorId = resolvedPlan.donor_id; }
              }
            }
            if (!subResolvedDonorId && pi.customer) {
              // 2025+ API: the PI event has no invoice field at all — the
              // customer is the only linkage. Only ever ONE non-canceled
              // subscription per customer resolves; ambiguity resolves
              // nothing (never mis-assign).
              const rsRows0 = await query(
                "SELECT id, donor_id FROM recurring_subscriptions WHERE stripe_customer_id=$1 AND org_id=$2 AND status <> 'canceled'",
                [pi.customer, orgRow0[0].id]);
              if (rsRows0.length === 1) { resolvedPlan = rsRows0[0]; subResolvedDonorId = resolvedPlan.donor_id; }
            }
            // FIX-93 item 3: the plan's person may be in the Trash, or erased. Then the charge is for whoever that was: by the
            // address on the record in the Trash, else by the one Stripe has (below), and the plan follows it (planPerson).
            if (resolvedPlan) {
              const own = await OP.planOwner(orgRow0[0].id, resolvedPlan.donor_id);
              subResolvedDonorId = own.live ? own.live.id : null;
              if (!own.live) { email = own.email || undefined; donorName = own.name || donorName; }
            }
            // FIX-161: no plan here, but somebody's record names it or its customer: it is theirs, by their own address and with
            // their marks, whichever of the charge's two messages comes first (server/core/planBack.js).
            const isKnown = async by => {
              known = await PB.knownBy(orgRow0[0].id, by);
              if (known && known.live) subResolvedDonorId = known.live.id;
              else if (known && known.email) { email = known.email; donorName = known.name || donorName; }
            };
            if (!resolvedPlan) await isKnown({ subscriptionId: invoiceSub || null, customerId: pi.customer || null });
            // BUILD-62 — the live-charge-that-left-no-trace fix. The two
            // lookups above both need a recurring_subscriptions row, and that
            // row is written by checkout.session.completed — a DIFFERENT
            // event that Stripe emits ~2s AFTER this one and delivers
            // concurrently. On a brand-new subscription the row does not exist
            // yet when this handler runs, so BOTH lookups miss, the donor is
            // unresolved, and the first real recurring charge is dropped
            // (money taken, no gift, 200 returned — Stripe never retries).
            // A money-recording handler must never depend on a SIBLING event
            // having been processed first: resolve the donor straight from
            // Stripe's own customer object, which always exists by the time
            // its PaymentIntent succeeds. (3-arg retrieve — stripe-node 22
            // does not read {stripeAccount} from the params position.)
            if (!subResolvedDonorId && !email && pi.customer) {
              try {
                const cust = await stripe.customers.retrieve(pi.customer, { expand: ["subscriptions"] }, { stripeAccount: accountId });
                // FIX-161: a record may name the plan and not its customer. Stripe says which plan this customer has.
                const has = ((cust && cust.subscriptions && cust.subscriptions.data) || []).map(s => s.id);
                if (!known && !resolvedPlan && has.length === 1) await isKnown({ subscriptionId: has[0] });
                if (!subResolvedDonorId && !email && cust && !cust.deleted && cust.email) {
                  email = cust.email;
                  if (!donorName) donorName = cust.name || cust.email;
                }
              } catch (e) { if (!saidNobody(e)) unanswered = e; console.error("[stripe] customer→donor fallback failed:", e.message); }
            }
          }
        } catch (e) { if (!saidNobody(e)) unanswered = e; console.error("[stripe] invoice→donor resolution failed:", e.message); }
        // FIX-157: nobody to put it on, only because the looking failed. Stripe is asked to tell it again (index.js).
        if (unanswered && !email && !subResolvedDonorId) throw unanswered;
      }
      // FIX-323: paid through a link Steward made. The payment names nobody; Stripe's Checkout Session names the payer.
      const link = !email && !subResolvedDonorId && !resolvedPlan && !pi.invoice && accountId ? await payerOf({ query, stripe }, event) : null;
      if (link) {
        ({ email, name: donorName, campaignId } = link);
        if (link.person) { known = { live: link.person }; subResolvedDonorId = link.person.id; }
      }

      const erasedId = (event.answered && event.answered.erasedId) || null;   // FIX-283: "Two gifts", for somebody erased while it waited
      if ((email || subResolvedDonorId || resolvedPlan || erasedId) && accountId) {
        const orgRow = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
        if (orgRow.length) {
          const orgId = orgRow[0].id;
          // CONNECT-5 item 3: one that looks like a gift already here is a question, before a person or a gift is written.
          // `answered` is that question's answer running this same handler (server/connections/stripeSameGift.js).
          const matched = event.answered && event.answered.giftId ? event.answered : null;
          // FIX-93: a payment told again is the gift it already is, before anybody is looked for: its person may be in the Trash
          // since, and a second telling is not a reason to make another one.
          const [had] = !matched && pi.id ? await query("SELECT id, donor_id, recurring_subscription_id AS plan FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2 LIMIT 1", [orgId, pi.id]) : [];
          if (had) {
            if (!had.plan) await lateToItsPlan({ orgId, giftId: had.id, donorId: had.donor_id, invoiceSub, pi });
            await paidItsItem(orgId, pi);
            return res.json({ received: true, duplicate: true });
          }
          const { feeAmount, feeSource, methodLabel, allBack } = await chargeFacts(pi, accountId);
          // FIX-323: a link's payment told again after all of it went back. Its refund found no gift to come off, so none is written.
          if (link && allBack && !event.answered) return res.json({ received: true, givenBack: true });
          if (pi.invoice && invoiceSub === undefined) {
            try { invoiceSub = invoiceSubscriptionId(await stripe.invoices.retrieve(pi.invoice, {}, { stripeAccount: accountId })) || null; }
            catch { /* unreachable Stripe (local/test): the donor-level fallback below */ }
          }
          await atGate.enter(orgId, pi.amount_received);
          if (await sameGift.ask(event, { orgId, donorId: subResolvedDonorId, email, donorName })) return res.json({ received: true, question: true });
          // BUILD-23 — idempotency guard. Stripe redelivers/retries webhook events
          // (on any non-2xx, timeout, or at-least-once redelivery), and this
          // handler previously inserted a fresh gift on every call — so a single
          // online donation could be recorded 2+ times (doubling the gift row,
          // the fin_transactions stamp, and donor total_giving/gift_count). The
          // payment_intent id is Stripe's natural per-charge key: if a gift for
          // this pi.id already exists in the org, this is a redelivery — no-op
          // (still 200 so Stripe stops retrying). Mirrors the
          // recoveryEventAlreadyProcessed(event.id) guard used elsewhere here.
          // BUILD-27 Part C (scenario 2): resolve-or-create the donor under a
          // per-(org,email) advisory lock so two PARALLEL webhooks for the SAME new
          // donor email can't both SELECT-nothing and both INSERT a donor (which
          // would split the gift/total across two rows). The lock serializes only
          // same-email concurrent creates; everything else stays parallel.
          // FIX-93: the lock, and the one answer to whose money this is, are server/core/onlinePerson.js. Live people only.
          const donorRow = matched || erasedId ? await query("SELECT id FROM donors WHERE id=$1 AND org_id=$2", [erasedId || matched.donorId, orgId])
            : [resolvedPlan ? await OP.planPerson(orgId, resolvedPlan, { email, name: donorName, who: SYS_STRIPE })
              : known && known.live ? known.live : await OP.personFor(orgId, { email, name: donorName, ownId: known && known.trashed ? known.id : null, who: SYS_STRIPE })];
          if (donorRow.length) {
            let donorId = donorRow[0].id;
            // BUILD-46 §1.2 — a gift under an email a verified donor account
            // holds attaches to that account (idempotent, fire-and-forget;
            // no-op with accounts off or no matching account).
            if (email) linkEmailToAccounts(orgId, email).catch(() => {});
            const giftId = matched ? matched.giftId : newId("g");
            // ORG_TZ_SEAM_OK (BUILD-75) — the gift DATE is the org's civil date.
            // The UTC slice dated a 9pm-ET Dec-31 gift as Jan 1: the wrong TAX
            // YEAR on the row every year-end statement and receipt reads.
            const today = event.answered ? event.answered.date : sameGift.paidOn(event, await orgTz(orgId));   // FIX-157: the day it was paid, however late it is told
            // Recurring RENEWAL attribution (attribution FIX): an invoice-generated
            // PI carries none of the checkout metadata, so a renewal charge through
            // a giving page used to land unattributed after the first month. The
            // subscription's own recurring_subscriptions row remembers its
            // page/campaign (stamped at checkout.session.completed). Resolve the
            // exact subscription via the PI's invoice when Stripe is reachable;
            // otherwise fall back to the donor's single attributed subscription —
            // ambiguity (2+ subs with different attributions) attributes nothing
            // rather than guessing (same never-mis-assign discipline as imports).
            // BUILD-57 — resolve the subscription behind ANY invoice-backed PI
            // (not only when attribution is missing): the gift row links back
            // to its subscription so the roster's "total given on this
            // subscription" is a real SUM over gift rows.
            let recurringSubDbId = null;
            if (pi.invoice || pi.customer) {
              try {
                let rsRow = null;
                try {
                  if (invoiceSub) {
                    const rows = await query(
                      "SELECT id, donor_id, campaign_id, giving_page_id, cover_fee_amount, fund_id FROM recurring_subscriptions WHERE stripe_subscription_id=$1 AND org_id=$2",
                      [invoiceSub, orgId]
                    );
                    rsRow = rows[0] || null;
                  }
                } catch { /* the donor-level fallback below */ }
                if (!rsRow && pi.customer) {
                  // 2025+ API: no pi.invoice — the stored checkout customer is
                  // the linkage; unique non-canceled sub or nothing.
                  const rows = await query(
                    "SELECT id, donor_id, campaign_id, giving_page_id, cover_fee_amount, fund_id FROM recurring_subscriptions WHERE stripe_customer_id=$1 AND org_id=$2 AND status <> 'canceled'",
                    [pi.customer, orgId]
                  );
                  if (rows.length === 1) rsRow = rows[0];
                }
                if (!rsRow) {
                  // Donor-level fallback: only when it's UNAMBIGUOUS. For the
                  // gift↔subscription LINK the bar is any single non-canceled
                  // sub; for ATTRIBUTION it stays "one distinct attribution"
                  // (2+ subs with different attributions attribute nothing).
                  // FIX-161: never a plan whose Stripe customer is known and is another one: this charge isn't that plan's.
                  const rows = await query(
                    `SELECT id, donor_id, campaign_id, giving_page_id, cover_fee_amount, fund_id FROM recurring_subscriptions
                      WHERE org_id=$1 AND donor_id=$2 AND status <> 'canceled' AND ($3::text IS NULL OR stripe_customer_id IS NULL OR stripe_customer_id = $3)`,
                    [orgId, donorId, pi.customer || null]
                  );
                  if (rows.length === 1) rsRow = rows[0];
                  else if (!campaignId && !givingPageId && !fundId) {
                    const attributed = rows.filter(r => r.campaign_id || r.giving_page_id || r.fund_id);
                    const distinct = new Set(attributed.map(r => `${r.campaign_id || ""}|${r.giving_page_id || ""}|${r.fund_id || ""}`));
                    if (distinct.size === 1) rsRow = attributed[0];
                  }
                }
                if (rsRow) {
                  recurringSubDbId = rsRow.id;
                  await OP.planPerson(orgId, rsRow, { to: donorId, who: SYS_STRIPE });   // FIX-93: a plan found by its payment never stays on somebody she can't see
                  if (!campaignId && !givingPageId && !fundId) {
                    campaignId = rsRow.campaign_id || null;
                    givingPageId = rsRow.giving_page_id || null;
                    // BUILD-56 — the sub's FUND designation carries onto every
                    // renewal (validated org-owned below with the gift insert's
                    // own fund guard).
                    fundId = rsRow.fund_id || null;
                    const rsCover = parseFloat(rsRow.cover_fee_amount) || 0;
                    if (!coverFeeAmount && rsCover > 0 && rsCover < amount) coverFeeAmount = rsCover;
                  }
                }
              } catch (e) { console.error("[stripe] renewal attribution lookup failed:", e.message); }
            }
            // Check if donor was lapsed before updating stage
            const donorPreRow = await query("SELECT stage, gift_count, name FROM donors WHERE id=$1", [donorId]);
            let wasLapsed = donorPreRow[0]?.stage === 'lapsed';
            let wasFirstGift = (donorPreRow[0]?.gift_count || 0) === 0;
            // Walk finding W-7: on the subscription-resolved path (§2a) both
            // donorName and email are empty — the thank-task read "undefined".
            const thankName = donorName || email || donorPreRow[0]?.name || "donor";
            // BUILD-27 Part C (scenario 2): RESERVE the gift by its Stripe pi.id
            // atomically. Under a PARALLEL webhook redelivery, exactly one INSERT
            // wins the uq_gifts_stripe_pi unique; the loser's RETURNING is empty and
            // it does ZERO money side-effects (no donor total bump, no ledger row).
            // Replaces the old check-then-insert dedup that raced. Still 200 so
            // Stripe stops retrying.
            // Designation must be a real fund of THIS org — metadata is our own
            // /donate stamp, but validate anyway (never trust webhook payloads).
            if (fundId) {
              const fundOk = await query("SELECT id FROM fin_funds WHERE id=$1 AND org_id=$2", [fundId, orgId]);
              if (!fundOk.length) fundId = null;
            }
            // BUILD-88a A.1 — THROUGH THE ONE FUNCTION. The reservation, the
            // donor rollup, the ledger stamp and the timeline entry were four
            // statements here; the conflict key is still Stripe's payment
            // intent, which is what makes a redelivery a no-op. A card gift
            // knows its payment method, and used to write none.
            // BUILD-98 (switch) Part 4 — a ticket bought online. The level is
            // re-read here (org-scoped), never trusted from the metadata's
            // amounts, and the fair-market split rides on the gift so the
            // auto-issued receipt states the deductible part.
            let evLevel = null, evRow = null;
            const evQty = Math.max(1, parseInt(pi.metadata?.event_qty || "1", 10) || 1);
            if (pi.metadata?.event_level_id) {
              [evLevel] = await query("SELECT * FROM event_levels WHERE id=? AND org_id=?", [pi.metadata.event_level_id, orgId]);
              if (evLevel) [evRow] = await query("SELECT * FROM events WHERE id=? AND org_id=?", [evLevel.event_id, orgId]);
              if (!evRow) evLevel = null;
            }
            const EVm = evLevel ? await EV_READY : null;

            // BUILD-101 Part 4 — a membership bought online, or a renewal charge
            // on an auto-renewing one (its level rides the subscription row).
            // Re-read org-scoped; the metadata's word is never the price.
            let memLevel = null;
            if (!evLevel) {
              let memLevelId = pi.metadata?.membership_level_id || null;
              if (!memLevelId && recurringSubDbId) {
                const [rsm] = await query("SELECT membership_level_id FROM recurring_subscriptions WHERE id=$1 AND org_id=$2", [recurringSubDbId, orgId]);
                memLevelId = rsm?.membership_level_id || null;
              }
              if (memLevelId) [memLevel] = await query("SELECT * FROM membership_levels WHERE id=? AND org_id=?", [memLevelId, orgId]);
            }
            const MBm = memLevel ? await MB_READY : null;
            // PARITY-2 Part 4: an auction win, paid. The item is re-read
            // org-scoped and the bid in the metadata must STILL be its winning
            // bid (auctionCore's one ordering); the fair-market split is the
            // item's value, never more than was paid, so the receipt states
            // the amount over it as the deductible part, as a ticket's does.
            let auWin = null;
            if (!evLevel && !memLevel && pi.metadata?.auction_item_id) {
              const [ai] = await query(`SELECT org_id, auction_id FROM auction_items WHERE id=? AND org_id=?`, [pi.metadata.auction_item_id, orgId]);
              if (ai) {
                // FIX-231: taken first, and only for the bid it was opened for; from here on the winner can't be replaced.
                const claim = await AP.claim(orgId, pi.metadata.auction_item_id, pi.id, pi.metadata.auction_bid_id);
                const st = (await AC.itemStates(query, orgId, ai.auction_id)).find(x => x.id === pi.metadata.auction_item_id);
                const [au] = await query(`SELECT a.title, e.name AS event_name, a.event_id FROM auctions a
                                            LEFT JOIN events e ON e.id=a.event_id AND e.org_id=a.org_id WHERE a.id=? AND a.org_id=?`, [ai.auction_id, orgId]);
                if (st && au && st.bid_id === pi.metadata.auction_bid_id) auWin = { item: st, auction: au };
                else console.error(`[auction] ${pi.id} names item ${pi.metadata.auction_item_id} whose winning bid is not ${pi.metadata.auction_bid_id}`);
                // FIX-20 Part 1: ONE ITEM, ONE PAID WINNER. Two checkouts opened
                // at the same moment can both be paid, and each arrives here
                // with its own payment intent, so the gift's Stripe key cannot
                // tell them apart. The item is CLAIMED by the first payment in
                // one UPDATE: Postgres serialises the two on the row lock and
                // the second re-reads a claimed row. A redelivery of the winning
                // payment passes the claim again and recordGift's own key makes
                // it a no-op. The losing payment records NO gift: it is flagged
                // for a refund that a person makes in Stripe. Steward never
                // refunds on its own.
                // FIX-231: the claim is auctionPaid.js's, because a check or a file can have paid for it too, or the winner be somebody else now.
                if (claim.written && !matched) return res.json({ received: true, duplicate: true });   // recorded once already, and that gift was taken away since
                if (!claim.mine) {
                  await run(
                    `INSERT INTO auction_refund_flags (id,org_id,auction_id,item_id,stripe_payment_id,amount,payer_name,payer_email,donor_id,
                                                       kept_payment_id,created_by,created_by_name)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (org_id, stripe_payment_id) DO NOTHING`,
                    [newId("arf"), orgId, ai.auction_id, pi.metadata.auction_item_id, pi.id, amount,
                     donorName || null, email || null, donorId, claim.kept, SYS_STRIPE.id, SYS_STRIPE.name]);
                  console.error(`[auction] ${pi.id} paid for item ${pi.metadata.auction_item_id}, which another payment already paid or whose winner has changed; no gift recorded, flagged for a refund in Stripe`);
                  return res.json({ received: true, auctionAlreadyPaid: true });
                }
              }
            }
            await require("../../shared/raceHold").at(`gift-gap:stripe:${orgId}`);
            const written = matched ? await sameGift.attach({ orgId, giftId, paymentId: pi.id, campaignId, givingPageId, peerFundraiserId,
              subscriptionId: recurringSubDbId, fee: feeAmount, feeSource }) : await recordGift({
              ...(auWin ? {
                quidProQuoValue: Math.min(Number(auWin.item.fmv) || 0, amount),
                quidProQuoDesc: AC.quidProQuoDesc(auWin.item),
                campaign: auWin.auction.event_name || "",
                membershipRenewal: false,
              } : {}),
              ...(memLevel ? {
                quidProQuoValue: Math.min(Number(memLevel.fmv), amount),
                quidProQuoDesc: MBm.quidProQuoDescription({ levelName: memLevel.name, benefits: memLevel.benefits || [] }),
                membershipRenewal: false,
              } : {}),
              ...(evLevel ? {
                quidProQuoValue: Math.min(Number(evLevel.fmv) * evQty, amount),
                quidProQuoDesc: EVm.quidProQuoDescription({ eventName: evRow.name, levelName: evLevel.name, qty: evQty, kind: evLevel.kind }),
                campaign: evRow.name,
              } : {}),
              orgId, donorId, giftId, amount, date: today,
              // LIVE-1 — which door, for the after-change step recordGift calls.
              door: givingPageId ? "giving_page" : "stripe_webhook",
              // BUILD-102 Part 5 — stored ON THE GIFT, so "which email brought
              // this in" is answered by the report builder over the same rows
              // every money figure comes from.
              utmSource: pi.metadata?.utm_source || null,
              utmMedium: pi.metadata?.utm_medium || null,
              utmCampaign: pi.metadata?.utm_campaign || null,
              type: "cash", notes: evLevel ? `${evQty} × ${evLevel.name}, ${evRow.name}` : memLevel ? `${memLevel.name} membership`
                : auWin ? `Auction: ${auWin.item.title}, ${auWin.auction.title}` : "Online payment via Stripe",
              // GIVE-2 §5 — the method the donor actually used, and what the
              // processor actually took, both read off the charge above.
              paymentMethod: methodLabel, processorFeeAmount: feeAmount, processorFeeSource: feeSource,
              fundId, campaignId, givingPageId,
              peerFundraiserId, coverFeeAmount, recurringSubscriptionId: recurringSubDbId,
              stripePaymentId: pi.id || null, conflict: pi.id ? "stripe" : null,
              // A donor who designated nothing has designated nothing.
              defaultFund: false,
              actorId: SYS_STRIPE.id, actorName: SYS_STRIPE.name,
              // BUILD-81 — a live one-time gift opens a thread (next step
              // "Thank", +2 days), after its journeys have had their turn
              // (JOBS-1). Recurring charges are excluded: their thank-you path
              // is transactional and automatic, and a thread per renewal
              // would be noise, not remembering.
              thread: recurringSubDbId ? null : SYS_STRIPE,
              ledgerDescription: "Online gift via Stripe", ledgerSource: "online",
              timelineNote: link ? "Online donation through a payment link" : "Online donation via the giving page", onSaved: atGate.leave,
              source: "stripe",
            });
            atGate.leave();
            if (written.duplicate) {
              if (auWin) await paidItsItem(orgId, pi);   // FIX-231
              console.log(`[stripe] payment_intent.succeeded ${pi.id} already recorded — skipping duplicate (race-safe)`);
              return res.json({ received: true, duplicate: true });
            }
            // FIX-251: merged while it was being saved, so the receipt, the thank-you and the rest are for the one who was kept.
            const kept = await require("../../dataHealth/mergedMeanwhile").nowOn(orgId, donorId, written);
            if (kept) { donorId = kept.id; wasLapsed = kept.stage === "lapsed"; wasFirstGift = (kept.gift_count || 0) <= 1; }
            // FIX-161: a lost plan may have been put back while this was being saved.
            // An error doesn't stop the rest: it is thrown at the end, so Stripe tells the payment again and `had`, above, ties it.
            let untied = null;
            if (!recurringSubDbId) await lateToItsPlan({ orgId, giftId, donorId, invoiceSub, pi }).catch(e => { untied = e; });
            // PARITY-2 Part 3: a gift given from an event's public page with
            // no ticket belongs to that event. The id is our own metadata, and
            // it is re-checked against THIS org before it is written.
            if (!evLevel && pi.metadata?.event_gift_id && written.gift?.id) {
              await run(`UPDATE gifts SET event_id = e.id FROM events e
                          WHERE gifts.id = ? AND gifts.org_id = ? AND gifts.event_id IS NULL
                            AND e.id = ? AND e.org_id = gifts.org_id`,
                [written.gift.id, orgId, String(pi.metadata.event_gift_id)])
                .catch(e => console.error("[stripe] stamping the event on a gift:", e.message));
            }
            // BUILD-102 Part 3 — the form's tribute, employer and answers. Runs
            // only for a gift the duplicate guard just let through, so a
            // redelivered webhook writes no second tribute draft and no second
            // match pledge. Its failure is logged and costs the donation nothing.
            const formMeta = pi.metadata || {};
            if (formMeta.tribute_type || formMeta.employer || Object.keys(formMeta).some(k => k.startsWith("q_"))) {
              await applyFormAsks(orgId, written.gift, formMeta, SYS_STRIPE)
                .catch(e => console.error("[form] applying what the form asked:", e.message));
            }
            // BUILD-102 Part 6 — the COMPLETION, counted here and nowhere else. A
            // page reports a view and a start; only the webhook knows money moved,
            // and it runs inside the duplicate guard, so a redelivered event cannot
            // count a second gift. The money is the CHARGED amount, which is what
            // "average gift through this form" honestly means.
            if (givingPageId) {
              await bumpFormEvent(orgId, givingPageId, "completions",
                { variant: formMeta.variant || null, cents: Math.round(amount * 100) })
                .catch(e => console.error("[forms] counting a completion:", e.message));
            }
            // BUILD-103 — the donor's own choice about their first name,
            // carried from the form and written on the gift the fundraiser's
            // dashboard reads. Never defaulted on.
            if (peerFundraiserId && pi.metadata?.show_name_to_fundraiser === "1") {
              await run(`UPDATE gifts SET show_name_to_fundraiser = true WHERE id=? AND org_id=?`, [giftId, orgId]).catch(() => {});
            }
            // CAMPAIGN-2 — and the donor's own choice about the PUBLIC page,
            // written the same way and never defaulted on. Two different
            // audiences, two different answers, two columns.
            if (pi.metadata?.show_name_publicly === "1") {
              await run(`UPDATE gifts SET show_name_publicly = true WHERE id=? AND org_id=?`, [giftId, orgId]).catch(() => {});
            }
            if (evLevel) {
              // EVENTS-2 — THE REGISTRATION IS CONFIRMED HERE AND NOWHERE ELSE.
              // The page held a seat; this is what turns the hold into a place
              // on the list, with the names of everybody coming on the ticket
              // and whatever they told us about food. A checkout that never
              // completes reaches none of this and its hold simply runs out.
              await registerForEvent({ orgId, event: evRow, level: evLevel, donorId, qty: evQty, giftId,
                guests: String(pi.metadata?.event_guests || "").split("|").map(x => x.trim()).filter(Boolean),
                dietary: String(pi.metadata?.event_dietary || "").trim() || null,
                notify: true,
                who: SYS_STRIPE }).catch(e => console.error("[event] webhook registration:", e.message));
              if (pi.metadata?.event_hold_id) {
                await run(`UPDATE event_seat_holds SET confirmed_at=NOW() WHERE id=? AND org_id=? AND confirmed_at IS NULL`,
                  [pi.metadata.event_hold_id, orgId]).catch(() => {});
              }
            }
            if (auWin) {
              // FIX-231: the item, its event on the gift, and what still asked for the money, together. An error is thrown at the end,
              // so Stripe tells the payment again and `had`, above, marks it.
              if (matched) await AP.saysWhatItBought(orgId, giftId, { value: AP.valueOf(auWin.item) / 100, desc: AC.quidProQuoDesc(auWin.item) }).catch(e => { untied = e; });
              await AP.mark(orgId, auWin.item.id, giftId, SYS_STRIPE).catch(e => { console.error("[auction] marking paid:", e.message); untied = e; });
            }
            if (memLevel) {
              await attachOnlineMembership({ orgId, donorId, levelId: memLevel.id, giftId, welcome: !(await PB.wasPutBack(orgId, recurringSubDbId)) })
                .catch(e => console.error("[membership] webhook attach:", e.message));
            }
            // Stage promotion is a decision ABOUT the gift, not the gift.
            await run(
              `UPDATE donors SET
                 stage = CASE WHEN stage = 'lapsed' THEN 'steward' WHEN stage IN ('prospect','cultivate') THEN 'steward' ELSE stage END
               WHERE id = $1`, [donorId]
            );
            // BUILD-22 — auto-unlapse is logged as a move + timeline entry so a
            // lapsed→steward jump on an online gift is transparent, not silent.
            if (wasLapsed) {
              await recordAutoMove(orgId, donorId, "lapsed", "steward", "Auto: new gift after a year-long gap").catch(e => console.error("[smart-move] webhook unlapse:", e.message));
            }
            // Re-engagement task for previously lapsed donors
            if (wasLapsed) {
              await run(
                "INSERT INTO tasks (id,org_id,title,priority,done,due,created_by,created_by_name) VALUES ($1,$2,$3,'high',0,$4,$5,$6)",
                [newId("t"), orgId, `Gave again after a year-long gap, follow up with ${donorName||email} within 48 hours`,
                 orgToday(await orgTz(orgId), new Date(Date.now()+2*24*60*60*1000)), SYS_STRIPE.id, SYS_STRIPE.name]   // ORG_TZ_SEAM_OK (FIX-14 Part 2b)
              ).catch(()=>{});
            }
            // The ledger stamp is recordGift's — one place, BUILD-58 W-3's
            // self-healing chart included, under the BUILD-83 posting rule.
            // SENDS-1: one thank-you task per gift, through its one writer (an open thank-you step counts).
            if (!matched) await require("../../shared/thankYouOnce").thankYouTaskOnce({ orgId, donorId, giftId,
              title: `Send personal thank-you to ${thankName} for $${amount} online gift`, actor: SYS_STRIPE })
              .catch(e => console.error("[webhook] thank-you task:", e.message));

            // Tax receipt — fire-and-forget, must never fail/500 the
            // webhook itself (Stripe would retry the whole event on a
            // 500; issueGiftReceipt's own idempotency guard already makes
            // a retry safe regardless, so there's nothing gained by
            // blocking the response on this). No-ops cleanly if the org
            // hasn't enabled receipts yet.
            // FIX-157: in a line of its own, with the gift alert below. Each keeps a connection while it asks for another.
            afterGifts(async () => {
              try {
                const [orgFull] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
                const [donorFull] = await query("SELECT * FROM donors WHERE id=?", [donorId]);
                const [giftFull] = await query("SELECT * FROM gifts WHERE id=?", [giftId]);
                if (matched && donorFull && !donorFull.email) donorFull.email = email;   // typed with no address: the one they gave with
                if (orgFull && donorFull && giftFull && !(event.answered && !event.answered.receipt)) await issueGiftReceipt(giftFull, orgFull, donorFull, { send: true, by: SYS_STRIPE });
              } catch (e) { console.error("[receipts] webhook issueGiftReceipt failed:", e.message); }
            }).catch(console.error);

            // BUILD-13 workflows — gift_received (covers new-donor + major-gift
            // recipes). Fire-and-forget; must never 500 the webhook (Stripe
            // retries on 500, and fireWorkflows is idempotent per giftId anyway).
            if (!matched) afterGifts(() => fireWorkflows(orgId, "gift_received", {
              dedupKey: `gift:${giftId}`, donorId, giftId, amount, isFirstGift: wasFirstGift,
              entityType: "gift", entityId: giftId,
            })).catch(e => console.error("[workflow] gift_received:", e.message));

            // BUILD-81 — a live one-time gift opens a thread: recordGift's
            // `thread` above, opened by the gift's journeys handler (JOBS-1).
            if (untied) throw untied;
          }
        }
      }
    }
}

// FIX-231: a payment told again whose gift is here: the item it won is marked paid by it, if that was cut off the first time.
async function paidItsItem(orgId, pi) {
  const itemId = pi.metadata && pi.metadata.auction_item_id;
  if (!itemId || await AP.winningBid(orgId, itemId) !== pi.metadata.auction_bid_id) return;   // somebody else's item now
  const [g] = await query(`SELECT g.id FROM gifts g JOIN auction_items i ON i.org_id = g.org_id AND i.id = ? AND i.paid_payment_id = g.stripe_payment_id AND i.paid_gift_id IS NULL
                            WHERE g.org_id = ? AND g.stripe_payment_id = ?`, [itemId, orgId, pi.id]);
  if (g) await AP.mark(orgId, itemId, g.id, SYS_STRIPE);
}

// FIX-161: a gift saved with no plan, whose plan was put back meanwhile. It is tied to it, and pays for the membership that
// plan renews: no welcome, because nobody just joined.
async function lateToItsPlan({ orgId, giftId, donorId, invoiceSub, pi }) {
  if (!invoiceSub && !pi.customer) return;
  const plan = await PB.tieLate({ orgId, giftId, subscriptionId: invoiceSub || null, customerId: pi.customer || null });
  if (plan && plan.membership_level_id && await PB.wasPutBack(orgId, plan.id)) await attachOnlineMembership({ orgId, donorId, levelId: plan.membership_level_id, giftId, welcome: false });
}

// ── BUILD-102 (Steward Give) Part 3 — WHAT THE FORM ASKED, APPLIED ─────────
// A tribute rides BUILD-98 Part 1's `writeGiftExtras`, so a tribute notice is a
// DRAFT and Steward never sends it; the employer opens BUILD-98's match pledge on
// the employer's own record; an answer lands in the BUILD-78 custom-field value
// the report builder already reads. Three existing seams, no fourth.
//
// NOTHING HERE IS A SECOND GIFT PATH. The gift already exists when this runs, and
// this only hangs the answers off it — so a failure costs the tribute draft, never
// the donation.
async function applyFormAsks(orgId, gift, meta, who) {
  await GC_READY;
  const out = { tribute: false, tributeNotice: false, matchPledgeId: null, answers: 0, created: 0, unresolved: [] };
  const md = meta || {};
  const cache = new Map(), made = { count: 0 };
  const raw = {};

  const tributeType = GC.normaliseTributeType(md.tribute_type || "");
  const tributeName = String(md.tribute_name || "").trim();
  if (tributeType && tributeName) {
    // THE HONOUREE IS A RECORD WHEN THERE IS ONE AND A NAME WHEN THERE IS NOT —
    // the BUILD-98 rule. A form never invents a record for a memorial: somebody
    // who has died is not a prospect, and creating one would put them on a
    // mailing list.
    const hid = await donorByNameOrCreate(orgId, tributeName, { create: false, cache });
    raw.tribute = { type: tributeType, donorId: hid, name: tributeName,
                    notifyName: String(md.notify_name || "").trim() || null,
                    notifyEmail: String(md.notify_email || "").trim() || null };
  }

  const employer = String(md.employer || "").trim();
  if (employer) {
    // AN EMPLOYER IS AN ORGANISATION, found or created as one — the same call the
    // importer makes, so a form and a spreadsheet cannot disagree about it.
    const eid = await donorByNameOrCreate(orgId, employer, { create: true, kind: "organisation", who, cache, made });
    if (eid && eid !== gift.donor_id) raw.match = { employerId: eid };
    out.created = made.count;
  }

  if (raw.tribute || raw.match) {
    const cents = money.toCents(gift.amount) ?? 0;
    const ck = await checkGiftExtras(orgId, gift.donor_id, cents, raw);
    if (ck.errors || ck.notFound) {
      out.unresolved.push({ kind: "extras", why: (ck.errors || ["not found"]).join("; ") });
    } else {
      const r = await writeGiftExtras(orgId, gift, ck.extras, { actorId: who.id, actorName: who.name });
      out.tribute = !!ck.extras.tribute;
      out.tributeNotice = !!r.tributeNotice;
      out.matchPledgeId = r.matchPledgeId || null;
    }
  }

  // THE ANSWERS. `custom_field_defs` + `donors.custom_fields` is the pair the
  // report builder reads (`d.custom_fields->>'key'`), which is what makes an
  // answer filterable in a saved report like any other field. An answer to a
  // question whose definition has since been archived is DROPPED rather than
  // written somewhere nothing can see it.
  const answers = Object.entries(md).filter(([k]) => k.startsWith("q_"))
    .map(([k, v]) => [k.slice(2), v]).filter(([k]) => k);
  if (answers.length) {
    const defs = await query(
      "SELECT key, type FROM custom_field_defs WHERE org_id=? AND entity='donor' AND archived_at IS NULL", [orgId]);
    const known = new Map(defs.map(d => [d.key, d.type]));
    const patch = {};
    for (const [k, v] of answers) {
      const t = known.get(k);
      if (!t) { out.unresolved.push({ kind: "answer", name: k, why: "no field on file" }); continue; }
      patch[k] = t === "checkbox" ? (String(v) === "yes") : String(v);
    }
    if (Object.keys(patch).length) {
      // Merged, never replaced: a donor who answered a different form last year
      // keeps that answer.
      await run(
        `UPDATE donors SET custom_fields = COALESCE(custom_fields,'{}'::jsonb) || ?::jsonb, updated_at=NOW()
          WHERE id=? AND org_id=?`, [JSON.stringify(patch), gift.donor_id, orgId]);
      out.answers = Object.keys(patch).length;
    }
  }
  return out;
}
return { giftEvents: atTheGate(giftEvents) };
}

module.exports = {
  mount,
};
