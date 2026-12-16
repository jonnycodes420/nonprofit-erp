// routes/webhooks.js — the Stripe donation webhook, and where the other webhooks are mounted.
//
// FIX-1 split: moved here VERBATIM from server.js. SPLIT-7 is moving it on into
// server/webhooks/, one module per provider: Resend, Mailchimp, PayPal, Steward's own
// billing, unsubscribe, Stripe's connect routes and inbound mail are there now.
// This file only shrinks (scripts/ci/arch-check.js "split-shells").
//
// How it is wired, so it behaves exactly as the one file did:
//   * server.js still mounts routers.r0 and routers.r1 at the same two places. Each
//     module's router sits inside them in the order below, the order its first route
//     held in the one file. Two routes that can answer the same request keep the
//     order they had (scripts/ci/route-diff.js checks it against main).
//   * server.js still calls mount() once, at the end of boot. mountAll() mounts
//     each module after the ones it reads: what a module's mount() hands back,
//     the next one finds on ctx.
//   * recordUnsubscribe, which other files read from here, is still exported from
//     here, from the module that now holds it.
// Tests read the old file through readSource("server.js") and
// splitText("routes/webhooks.js") (scripts/lib/readSource.js).
const express = require("express");
const AC = require("../server/events/auctionCore");   // PARITY-2 Part 4: who won, and the split
const TL = require("../server/donors/timelineLine");   // WIRE-1 rule 2: every act lands on the timeline
const DG = require("../server/give/declinedGift");   // MONEY-3 item 1: a declined card
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const { sql } = require("../server/db/sql");   // REDTEAM-2: SQL text only from the code

const routers = {
  r0: express.Router(),
  r1: express.Router(),
  s0: express.Router(),
};

// The order Express tries them in: the order the routes held in the one file.
routers.r0.use(routers.s0);   // the routes still below
routers.r0.use(require("../server/webhooks/resend").routers.r0);
routers.r0.use(require("../server/webhooks/mailchimp").routers.r0);
routers.r0.use(require("../server/webhooks/paypal").routers.r0);
routers.r0.use(require("../server/webhooks/steward").routers.r0);
routers.r1.use(require("../server/webhooks/unsubscribe").routers.r1);
routers.r1.use(require("../server/webhooks/stripe/connect").routers.r1);
routers.r1.use(require("../server/webhooks/inbound").routers.r1);

function mount(ctx) {
const {
  bumpFormEvent, checkGiftExtras, donorByNameOrCreate, donorFacingOrgName, donorFromAddress,
  donorMailDecision, donorSendOpts, DUNNING_SCHEDULE_DAYS, enrollMembership, ensureOrgLedger, EV_READY,
  fireWorkflows, GC_READY, issueGiftReceipt, linkEmailToAccounts, logRecoveryEvent, logRecurringChange,
  MB_READY, mbCents, money, openSustainerLapseThread, orgToday, orgTz, portalTimeline, query,
  recalcDonorSummary, recalcPledgePayment, recordAutoMove, recordGift, registerForEvent,
  renewMembership, resend, run, runTx, stripe, unsubscribeEmailFooterHtml, withAdvisoryLock,
  withTransaction, writeGiftExtras,
} = ctx;
let app = routers.s0;
// server.js loads this ESM module at boot; the code below reads it only after
// awaiting the same promise, so this module keeps its own binding, set from it.
let GC = null;
GC_READY.then(m => { GC = m; });
// server.js loads this ESM module at boot; the code below reads it only after
// awaiting the same promise, so this module keeps its own binding, set from it.
let MB = null;
MB_READY.then(m => { MB = m; });
const SYS_STRIPE = { id: "system:stripe-webhook", name: "Stripe (online)" };

// BUILD-57 §2a — event-shape normalizers. Server-side RETRIEVES ride the
// pinned stripe-node API version (old shapes), but WEBHOOK payloads ride the
// endpoint/CLI API version: on 2025+ versions `invoice.subscription` moved to
// `invoice.parent.subscription_details.subscription` (metadata beside it),
// the line's price.recurring moved under `pricing`, and the PaymentIntent
// lost its `invoice` field entirely. Every handler reads through these so
// both generations of payload work.
const invoiceSubscriptionId = inv =>
  inv?.subscription || inv?.parent?.subscription_details?.subscription || null;
const invoiceSubMetadata = inv =>
  inv?.subscription_details?.metadata || inv?.parent?.subscription_details?.metadata || null;
const invoiceLineInterval = inv => {
  const line = inv?.lines?.data?.[0];
  return line?.price?.recurring?.interval
    || line?.pricing?.price_details?.recurring?.interval
    || (line?.parent?.subscription_item_details ? (line?.plan?.interval || null) : null)
    || line?.plan?.interval || null;
};

// FIX-44 · A BAD BODY IS A CLEAN 400, AND SAYS WHY IN ONE LOG LINE. The raw
// parser's own error (a body past the limit, a broken stream) used to fall
// through to the final handler as a 500, and a real Stripe event past the old
// 100kb default would have been retried by Stripe for days. tenant-matrix's
// anonymous probe of this route twice got ECONNRESET on CI (RECONCILE-1,
// FIX-43); it never reproduced locally (300 bad bodies, server up), so each
// refusal now names what it saw: the next one tells us whether the request
// arrived at all.
const stripeWebhookRaw = express.raw({ type: "application/json", limit: "1mb" });
function stripeWebhookRefused(req, reason) {
  console.warn(`[stripe-webhook] refused (${reason}): ${req.headers["content-length"] || "?"} bytes, content-type ${req.headers["content-type"] || "none"}, signature ${req.headers["stripe-signature"] ? "present" : "absent"}, connection ${req.headers.connection || "none"}`);
}
// Stripe webhook must receive raw body — register BEFORE express.json()
app.post("/stripe/webhook", (req, res, next) => stripeWebhookRaw(req, res, err => {
  if (!err) return next();
  stripeWebhookRefused(req, err.type || err.code || "unreadable body");
  return res.status(400).json({ error: "Webhook body could not be read." });
}), async (req, res) => {
  if (!stripe) return res.status(503).json({ error: "Stripe not configured" });
  const sig = req.headers["stripe-signature"];
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    stripeWebhookRefused(req, sig ? "signature did not verify" : "no signature");
    return res.status(400).json({ error: `Webhook signature failed: ${err.message}` });
  }

  try {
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
      let subResolvedDonorId = null;
      if (!email && accountId && (pi.invoice || pi.customer)) {
        try {
          const orgRow0 = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
          if (orgRow0.length) {
            if (pi.invoice) {
              const invObj = await stripe.invoices.retrieve(pi.invoice, {}, { stripeAccount: accountId });
              const invSub = invoiceSubscriptionId(invObj);
              if (invSub) {
                const rsRows0 = await query(
                  "SELECT donor_id FROM recurring_subscriptions WHERE stripe_subscription_id=$1 AND org_id=$2",
                  [invSub, orgRow0[0].id]);
                if (rsRows0.length) subResolvedDonorId = rsRows0[0].donor_id;
              }
            }
            if (!subResolvedDonorId && pi.customer) {
              // 2025+ API: the PI event has no invoice field at all — the
              // customer is the only linkage. Only ever ONE non-canceled
              // subscription per customer resolves; ambiguity resolves
              // nothing (never mis-assign).
              const rsRows0 = await query(
                "SELECT donor_id FROM recurring_subscriptions WHERE stripe_customer_id=$1 AND org_id=$2 AND status <> 'canceled'",
                [pi.customer, orgRow0[0].id]);
              if (rsRows0.length === 1) subResolvedDonorId = rsRows0[0].donor_id;
            }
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
                const cust = await stripe.customers.retrieve(pi.customer, {}, { stripeAccount: accountId });
                if (cust && !cust.deleted && cust.email) {
                  email = cust.email;
                  if (!donorName) donorName = cust.name || cust.email;
                }
              } catch (e) { console.error("[stripe] customer→donor fallback failed:", e.message); }
            }
          }
        } catch (e) { console.error("[stripe] invoice→donor resolution failed:", e.message); }
      }

      if ((email || subResolvedDonorId) && accountId) {
        const orgRow = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
        if (orgRow.length) {
          const orgId = orgRow[0].id;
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
          let donorRow = subResolvedDonorId
            ? await query("SELECT id FROM donors WHERE id=$1 AND org_id=$2", [subResolvedDonorId, orgId])
            : await withAdvisoryLock(`donor:${orgId}:${(email || "").toLowerCase()}`, async () => {
            let dr = await query("SELECT id FROM donors WHERE org_id=$1 AND email ILIKE $2", [orgId, email]);
            if (!dr.length && donorName) {
              const newDonorId = newId("d");
              await run(
                `INSERT INTO donors (id, org_id, name, email, status, stage, total_giving, gift_count, created_by, created_by_name)
                 VALUES ($1,$2,$3,$4,'active','steward',0,0,$5,$6)`,
                [newDonorId, orgId, donorName, email.toLowerCase(), SYS_STRIPE.id, SYS_STRIPE.name]
              );
              dr = [{ id: newDonorId }];
            }
            return dr;
          });
          if (donorRow.length) {
            const donorId = donorRow[0].id;
            // BUILD-46 §1.2 — a gift under an email a verified donor account
            // holds attaches to that account (idempotent, fire-and-forget;
            // no-op with accounts off or no matching account).
            if (email) linkEmailToAccounts(orgId, email).catch(() => {});
            const giftId = newId("g");
            // ORG_TZ_SEAM_OK (BUILD-75) — the gift DATE is the org's civil date.
            // The UTC slice dated a 9pm-ET Dec-31 gift as Jan 1: the wrong TAX
            // YEAR on the row every year-end statement and receipt reads.
            const today = orgToday(await orgTz(orgId));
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
                  if (pi.invoice) {
                    const invObj = await stripe.invoices.retrieve(pi.invoice, {}, { stripeAccount: accountId });
                    const invSub = invoiceSubscriptionId(invObj);
                    if (invSub) {
                      const rows = await query(
                        "SELECT id, campaign_id, giving_page_id, cover_fee_amount, fund_id FROM recurring_subscriptions WHERE stripe_subscription_id=$1 AND org_id=$2",
                        [invSub, orgId]
                      );
                      rsRow = rows[0] || null;
                    }
                  }
                } catch { /* unreachable Stripe (local/test) — donor-level fallback below */ }
                if (!rsRow && pi.customer) {
                  // 2025+ API: no pi.invoice — the stored checkout customer is
                  // the linkage; unique non-canceled sub or nothing.
                  const rows = await query(
                    "SELECT id, campaign_id, giving_page_id, cover_fee_amount, fund_id FROM recurring_subscriptions WHERE stripe_customer_id=$1 AND org_id=$2 AND status <> 'canceled'",
                    [pi.customer, orgId]
                  );
                  if (rows.length === 1) rsRow = rows[0];
                }
                if (!rsRow) {
                  // Donor-level fallback: only when it's UNAMBIGUOUS. For the
                  // gift↔subscription LINK the bar is any single non-canceled
                  // sub; for ATTRIBUTION it stays "one distinct attribution"
                  // (2+ subs with different attributions attribute nothing).
                  const rows = await query(
                    `SELECT id, campaign_id, giving_page_id, cover_fee_amount, fund_id FROM recurring_subscriptions
                      WHERE org_id=$1 AND donor_id=$2 AND status <> 'canceled'`,
                    [orgId, donorId]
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
            const wasLapsed = donorPreRow[0]?.stage === 'lapsed';
            const wasFirstGift = (donorPreRow[0]?.gift_count || 0) === 0;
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
            let feeAmount = 0, feeSource = null, methodLabel = "Card";
            try {
              const chargeId = pi.latest_charge
                || (Array.isArray(pi.charges?.data) && pi.charges.data[0]?.id)
                || null;
              if (chargeId && accountId) {
                const ch = await stripe.charges.retrieve(
                  chargeId, { expand: ["balance_transaction"] }, { stripeAccount: accountId });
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
                const st = (await AC.itemStates(query, orgId, ai.auction_id)).find(x => x.id === pi.metadata.auction_item_id);
                const [au] = await query(`SELECT a.title, e.name AS event_name, a.event_id FROM auctions a
                                            LEFT JOIN events e ON e.id=a.event_id AND e.org_id=a.org_id WHERE a.id=? AND a.org_id=?`, [ai.auction_id, orgId]);
                if (st && au && st.bid_id === pi.metadata.auction_bid_id) auWin = { item: st, auction: au };
                else console.error(`[auction] ${pi.id} names item ${pi.metadata.auction_item_id} whose winning bid is not ${pi.metadata.auction_bid_id}; recording the payment without the split`);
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
                const [claim] = await query(
                  `UPDATE auction_items
                      SET paid_payment_id = CASE WHEN paid_payment_id IS NULL AND paid_gift_id IS NULL THEN ? ELSE paid_payment_id END
                    WHERE id=? AND org_id=? RETURNING paid_payment_id`,
                  [pi.id, pi.metadata.auction_item_id, orgId]);
                if (claim && claim.paid_payment_id !== pi.id) {
                  await run(
                    `INSERT INTO auction_refund_flags (id,org_id,auction_id,item_id,stripe_payment_id,amount,payer_name,payer_email,donor_id,
                                                       kept_payment_id,created_by,created_by_name)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (org_id, stripe_payment_id) DO NOTHING`,
                    [newId("arf"), orgId, ai.auction_id, pi.metadata.auction_item_id, pi.id, amount,
                     donorName || null, email || null, donorId, claim.paid_payment_id || null, SYS_STRIPE.id, SYS_STRIPE.name]);
                  console.error(`[auction] ${pi.id} paid for item ${pi.metadata.auction_item_id}, which another payment already paid; no gift recorded, flagged for a refund in Stripe`);
                  return res.json({ received: true, auctionAlreadyPaid: true });
                }
              }
            }
            const written = await recordGift({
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
              timelineNote: "Online donation via the giving page",
              source: "stripe",
            });
            if (written.duplicate) {
              console.log(`[stripe] payment_intent.succeeded ${pi.id} already recorded — skipping duplicate (race-safe)`);
              return res.json({ received: true, duplicate: true });
            }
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
              await run(`UPDATE auction_items SET paid_gift_id=?, paid_at=NOW() WHERE id=? AND org_id=? AND paid_gift_id IS NULL`,
                [giftId, auWin.item.id, orgId]).catch(e => console.error("[auction] marking paid:", e.message));
              if (auWin.auction.event_id) {
                await run(`UPDATE gifts SET event_id=? WHERE id=? AND org_id=? AND event_id IS NULL`, [auWin.auction.event_id, giftId, orgId]).catch(() => {});
              }
            }
            if (memLevel) {
              await attachOnlineMembership({ orgId, donorId, levelId: memLevel.id, giftId })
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
            await require("../server/shared/thankYouOnce").thankYouTaskOnce({ orgId, donorId, giftId,
              title: `Send personal thank-you to ${thankName} for $${amount} online gift`, actor: SYS_STRIPE })
              .catch(e => console.error("[webhook] thank-you task:", e.message));

            // Tax receipt — fire-and-forget, must never fail/500 the
            // webhook itself (Stripe would retry the whole event on a
            // 500; issueGiftReceipt's own idempotency guard already makes
            // a retry safe regardless, so there's nothing gained by
            // blocking the response on this). No-ops cleanly if the org
            // hasn't enabled receipts yet.
            (async () => {
              try {
                const [orgFull] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
                const [donorFull] = await query("SELECT * FROM donors WHERE id=?", [donorId]);
                const [giftFull] = await query("SELECT * FROM gifts WHERE id=?", [giftId]);
                if (orgFull && donorFull && giftFull) await issueGiftReceipt(giftFull, orgFull, donorFull, { send: true, by: SYS_STRIPE });
              } catch (e) { console.error("[receipts] webhook issueGiftReceipt failed:", e.message); }
            })().catch(console.error);

            // BUILD-13 workflows — gift_received (covers new-donor + major-gift
            // recipes). Fire-and-forget; must never 500 the webhook (Stripe
            // retries on 500, and fireWorkflows is idempotent per giftId anyway).
            fireWorkflows(orgId, "gift_received", {
              dedupKey: `gift:${giftId}`, donorId, giftId, amount, isFirstGift: wasFirstGift,
              entityType: "gift", entityId: giftId,
            }).catch(e => console.error("[workflow] gift_received:", e.message));

            // BUILD-81 — a live one-time gift opens a thread: recordGift's
            // `thread` above, opened by the gift's journeys handler (JOBS-1).
          }
        }
      }
    }

    // PARITY-4 Part 2 · A CHECKOUT THAT EXPIRED UNPAID. The row was written
    // when the session was made; this marks it. A session Steward made before
    // rows existed is written now, from the metadata the form put on it. Only
    // a gift: an auction payment, a ticket or a membership is not one.
    if (event.type === "checkout.session.expired") {
      const session = event.data.object;
      const md = session.metadata || {};
      const email = String(md.donor_email || session.customer_email || session.customer_details?.email || "").trim();
      const orgRow = event.account ? await query("SELECT id FROM orgs WHERE stripe_account_id=?", [event.account]) : [];
      const orgId = orgRow.length ? orgRow[0].id : null;
      if (orgId && session.id && md.org_id === orgId) {
        const marked = await run("UPDATE gift_starts SET expired_at=COALESCE(expired_at, NOW()) WHERE checkout_session_id=? AND org_id=?", [session.id, orgId]);
        const isGift = !md.event_level_id && !md.membership_level_id && !md.auction_item_id && !md.auction_bid_id;
        if (!marked.changes && isGift && email) {
          const [first, ...rest] = String(md.donor_name || "").trim().split(/\s+/);
          await run(`INSERT INTO gift_starts (id, org_id, checkout_session_id, giving_page_id, form_name, amount, frequency, email, first_name, last_name,
                                              started_at, expired_at, created_by, created_by_name)
                     VALUES (?,?,?,?,?,?,?,?,?,?,to_timestamp(?),NOW(),?,?)`,
            [newId("gs"), orgId, session.id, md.giving_page_id || null, null,
             session.amount_total != null ? session.amount_total / 100 : null, md.frequency || null, email,
             first || null, rest.join(" ") || null, session.created || Math.floor(Date.now() / 1000), SYS_STRIPE.id, SYS_STRIPE.name]);
        }
      }
    }
    if (event.type === "payment_intent.payment_failed" || DG.closesDecline(event)) await DG.onEvent(event, { stripe });   // MONEY-3 item 1: a declined card leaves a record; a later success closes it. Sends nothing.
    if (event.type === "checkout.session.completed") {
      const session = event.data.object;
      if (session.mode === "subscription") {
        const email = session.customer_email || session.customer_details?.email;
        const accountId = event.account;
        if (email && accountId) {
          const orgRow = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
          if (orgRow.length) {
            const orgId = orgRow[0].id;
            const donorName = session.metadata?.donor_name || email;
            // BUILD-75 — the SAME per-(org,email) advisory lock the
            // payment_intent.succeeded handler uses (BUILD-27 scenario 2).
            // Stripe delivers checkout.session.completed and the PI event
            // CONCURRENTLY for a new subscription's first charge; this
            // resolve-or-create was the one bare check-then-insert left on
            // the pair, so the race minted TWO donor rows for one brand-new
            // donor (caught as a ~1-in-3 flake of webhook-ordering's "Q2
            // simultaneous" case — a flaky race test is a race, not a flake).
            const donorId = await withAdvisoryLock(`donor:${orgId}:${(email || "").toLowerCase()}`, async () => {
              // BUILD-77 Part 6 — a reconnect stitches to the EXISTING donor
              // by the signed id, then by email, then by name. It must NEVER
              // create a second record (the 26-months-of-history-stays-attached
              // guarantee); the negative — a reconnect matching nothing —
              // falls through to the normal resolve and creates a donor.
              const reconnectId = session.metadata?.reconnect_donor_id;
              if (reconnectId) {
                const rr = await query("SELECT id FROM donors WHERE id=$1 AND org_id=$2 AND deleted_at IS NULL", [reconnectId, orgId]);
                if (rr.length) return rr[0].id;
              }
              const dr = await query("SELECT id FROM donors WHERE org_id=$1 AND email ILIKE $2", [orgId, email]);
              if (dr.length) return dr[0].id;
              const freshId = newId("d");
              await run(
                `INSERT INTO donors (id, org_id, name, email, status, stage, total_giving, gift_count, created_by, created_by_name)
                 VALUES ($1,$2,$3,$4,'active','steward',0,0,$5,$6)`,
                [freshId, orgId, donorName, email.toLowerCase(), SYS_STRIPE.id, SYS_STRIPE.name]
              );
              return freshId;
            });
            const frequency = session.metadata?.frequency || "monthly";
            await run(
              `UPDATE donors SET stripe_subscription_id=$1, stripe_subscription_status='active', stripe_customer_id=$2,
               stage = CASE WHEN stage IN ('prospect','cultivate','lapsed') THEN 'steward' ELSE stage END
               WHERE id=$3`,
              [session.subscription, session.customer || null, donorId]
            );
            // BUILD-77 Part 6 — the donor is now LINKED: clear the imported
            // (unlinked) sustainer state, and if this completed a reconnect,
            // stamp the ledger (real event → the migration recovery number).
            const recurAmt77 = session.amount_total != null ? session.amount_total / 100 : null;
            await run(`UPDATE donors SET imported_sustainer=false WHERE id=$1 AND org_id=$2`, [donorId, orgId]).catch(() => {});
            // A reconnection is counted whether or not a reconnect link was
            // recorded first (a donor may complete a link forwarded to them,
            // or reconnect on their own) — UPSERT so the recovery number
            // reflects every sustainer who came back, stamped from THIS real
            // event, never an estimate.
            if (session.metadata?.reconnect_donor_id) {
              await run(
                `INSERT INTO reconnect_sends (id, org_id, donor_id, historical_interval, reconnected_at, new_subscription_id, reconnected_amount)
                 VALUES ($1,$2,$3,'month',NOW(),$4,$5)
                 ON CONFLICT (org_id, donor_id) DO UPDATE SET
                   reconnected_at = COALESCE(reconnect_sends.reconnected_at, NOW()),
                   new_subscription_id = EXCLUDED.new_subscription_id,
                   reconnected_amount = EXCLUDED.reconnected_amount`,
                [newId("rcs"), orgId, donorId, session.subscription, recurAmt77]
              ).catch(() => {});
            }
            const taskId = newId("t");
            await run(
              `INSERT INTO tasks (id, org_id, title, priority, done, created_at, created_by, created_by_name) VALUES ($1,$2,$3,'high',0,NOW(),$4,$5)`,
              [taskId, orgId, `Welcome ${donorName} as a ${frequency} recurring donor: send personal thank-you`, SYS_STRIPE.id, SYS_STRIPE.name]
            );
            // Health record for the failed-payment recovery system — created
            // 'active' up front so every recurring gift has one from day one,
            // not just the ones that eventually fail (see recurring_subscriptions
            // in CLAUDE.md). ON CONFLICT covers a redelivered webhook.
            const recurAmount = session.amount_total != null ? session.amount_total / 100 : null;
            // Attribution FIX — remember the subscription's page/campaign (and
            // any donor-covered-fee portion) so RENEWAL charges attribute too:
            // an invoice-generated PI carries no checkout metadata, so the
            // payment_intent.succeeded handler reads these columns back for
            // every renewal (see the renewal-attribution block above).
            const subCampaignId = session.metadata?.campaign_id || null;
            const subGivingPageId = session.metadata?.giving_page_id || null;
            // BUILD-56 — the FUND designation rides the sub row too (validated
            // org-owned, like the gift-insert guard: never trust webhook
            // payloads even though the metadata is our own /donate stamp).
            let subFundId = session.metadata?.fund_id || null;
            if (subFundId) {
              const fOk = await query("SELECT id FROM fin_funds WHERE id=$1 AND org_id=$2", [subFundId, orgId]);
              if (!fOk.length) subFundId = null;
            }
            let subCoverFee = 0;
            if (session.metadata?.cover_fees === "true" && session.metadata?.base_amount_cents && recurAmount != null) {
              const base = parseInt(session.metadata.base_amount_cents, 10);
              if (Number.isFinite(base) && base > 0 && recurAmount > base / 100) subCoverFee = recurAmount - base / 100;
            }
            const subInterval = frequency === "annual" ? "year" : "month";
            // BUILD-101 Part 4 — an auto-renewing membership's level, validated org-owned.
            let subMemLevel = session.metadata?.membership_level_id || null;
            if (subMemLevel) {
              const lOk = await query("SELECT id FROM membership_levels WHERE id=$1 AND org_id=$2", [subMemLevel, orgId]);
              if (!lOk.length) subMemLevel = null;
            }
            const insertedSub = await query(
              `INSERT INTO recurring_subscriptions (id, org_id, donor_id, stripe_subscription_id, stripe_customer_id, amount, interval, status, campaign_id, giving_page_id, cover_fee_amount, fund_id)
               VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8,$9,$10,$11)
               ON CONFLICT (stripe_subscription_id) DO NOTHING
               RETURNING id`,
              [newId("rsub"), orgId, donorId, session.subscription, session.customer || null, recurAmount, subInterval, subCampaignId, subGivingPageId, subCoverFee, subFundId]
            );
            // BUILD-57 — movement ledger: log 'created' only when the row was
            // genuinely reserved (a redelivered webhook logs nothing).
            // WIRE-1: starting a plan is a line on the person, once per
            // subscription however the events race (keyed on Stripe's id;
            // invoice.payment_failed below writes the same key).
            if (donorId && session.subscription) {
              await TL.timelineLine({ orgId, donorId,
                note: `Started giving ${recurAmount != null ? TL.lineMoney(recurAmount) + " " : ""}${TL.intervalWords(subInterval)}.`,
                actorId: "system:webhooks/stripe", actorName: "Stripe (online plan)",
                key: `recurring_started:${session.subscription}`,
                metadata: { via: "recurring", stripe_subscription_id: session.subscription } });
            }
            if (insertedSub.length) {
              await logRecurringChange(orgId, insertedSub[0].id, donorId, "created",
                { newAmount: recurAmount, interval: subInterval, actor: "donor" });
            } else {
              // BUILD-63 Part 3 — the checkout LOST the insert race. When a
              // brand-new subscription's FIRST charge declines,
              // invoice.payment_failed pre-creates the recurring_subscriptions
              // row on the fly — but it carries NO attribution (campaign / page /
              // fund / cover-fee), so with ON CONFLICT DO NOTHING the designation
              // this checkout knows would be lost forever, and every recovered
              // renewal would attribute to nothing. Backfill the attribution
              // columns that are still null (COALESCE never clobbers a value the
              // row already has). Idempotent, order-independent.
              await run(
                `UPDATE recurring_subscriptions SET
                   campaign_id = COALESCE(campaign_id, ?),
                   giving_page_id = COALESCE(giving_page_id, ?),
                   fund_id = COALESCE(fund_id, ?),
                   cover_fee_amount = COALESCE(NULLIF(cover_fee_amount, 0), ?),
                   stripe_customer_id = COALESCE(stripe_customer_id, ?),
                   updated_at = NOW()
                 WHERE stripe_subscription_id = ? AND org_id = ?`,
                [subCampaignId, subGivingPageId, subFundId, subCoverFee, session.customer || null, session.subscription, orgId]
              ).catch(() => {});
            }
            if (subMemLevel) {
              await run(`UPDATE recurring_subscriptions SET membership_level_id=COALESCE(membership_level_id, ?) WHERE stripe_subscription_id=? AND org_id=?`,
                [subMemLevel, session.subscription, orgId]);
              // The first charge's payment event may have arrived FIRST, before
              // this row existed to say it was a membership. That gift is the
              // most recent card gift of exactly this amount from this person
              // with no membership yet; attach is keyed on it, so it happens once.
              const [sub] = await query("SELECT id FROM recurring_subscriptions WHERE stripe_subscription_id=$1 AND org_id=$2", [session.subscription, orgId]);
              const [first] = await query(
                `SELECT g.id FROM gifts g WHERE g.org_id=$1 AND g.donor_id=$2 AND g.stripe_payment_id IS NOT NULL
                    AND round(g.amount::numeric * 100)::bigint = $3
                    AND (g.recurring_subscription_id IS NULL OR g.recurring_subscription_id=$4)
                    AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.org_id=g.org_id AND m.gift_id=g.id)
                  ORDER BY g.created_at DESC LIMIT 1`, [orgId, donorId, Math.round((recurAmount || 0) * 100), sub?.id || null]);
              if (first) {
                if (sub) await run("UPDATE gifts SET recurring_subscription_id=COALESCE(recurring_subscription_id, $1) WHERE id=$2", [sub.id, first.id]);
                await attachOnlineMembership({ orgId, donorId, levelId: subMemLevel, giftId: first.id })
                  .catch(e => console.error("[membership] checkout attach:", e.message));
              }
            }
            // BUILD-57 — a staff proposal completed by the donor on Stripe.
            // The proposal id rode our own checkout metadata; mark it done so
            // "pending donor action" clears on both staff surfaces.
            if (session.metadata?.proposal_id) {
              await run(
                `UPDATE recurring_proposals SET status='completed', completed_at=NOW(), updated_at=NOW()
                  WHERE id=$1 AND org_id=$2 AND status='pending'`,
                [session.metadata.proposal_id, orgId]
              ).catch(() => {});
            }
          }
        }
      }

      // Donor card-update flow completing (mode:"setup" — see GET
      // /recurring/update-card). Chose Checkout setup mode over the Stripe
      // Billing Customer Portal because the Portal requires its own
      // per-connected-account configuration across 100+ orgs; a setup-mode
      // Checkout Session is self-contained, so this branch handles it
      // directly rather than routing through the Portal's own webhook shape.
      // ── GIVE-2 §4 — THE CARD A DONOR ASKED STEWARD TO REMEMBER ──────────
      // A one-time Checkout that carried `remember_me` saved its payment
      // method on a customer on THE ORG'S OWN connected account. This is where
      // Steward writes down which customer and which method, so the donor can
      // give again in one tap from an email sign-in link.
      //
      // WHAT IS STORED: Stripe's id for the customer, Stripe's id for the
      // method, and the brand and last four digits — which is what a person
      // needs to recognise their own card, and is not enough for anybody to
      // charge it. No card number, no expiry, no CVC, not now and not ever.
      // Card details never touch Steward.
      //
      // HERE AND NOT IN `payment_intent.succeeded`, for two reasons: the
      // session is the only object that carries `customer`, and this event
      // arrives after the PI one (BUILD-62's ordering rule cuts the other way
      // for once) so the donor row the id belongs on already exists. If it
      // somehow does not, nothing is written and the donor simply gives the
      // ordinary way next time.
      if (session.mode === "payment" && session.metadata?.remember_me === "1" && event.account) {
        try {
          const email = session.customer_email || session.customer_details?.email || session.metadata?.donor_email || "";
          const [orgRowRm] = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [event.account]);
          if (orgRowRm && email && session.customer) {
            let pmId = null, brand = null, last4 = null;
            if (session.payment_intent) {
              const piRm = await stripe.paymentIntents.retrieve(
                String(session.payment_intent), { expand: ["payment_method"] }, { stripeAccount: event.account });
              const pm = piRm && typeof piRm.payment_method === "object" ? piRm.payment_method : null;
              pmId = pm?.id || (typeof piRm?.payment_method === "string" ? piRm.payment_method : null);
              brand = pm?.card?.brand || (pm?.type === "us_bank_account" ? "bank account" : pm?.type) || null;
              last4 = pm?.card?.last4 || pm?.us_bank_account?.last4 || null;
            }
            if (pmId) {
              // Matched on EXACT EMAIL, which is the one way this codebase
              // links a person, and scoped to the org — one org may never
              // charge a card saved with another.
              await run(
                `UPDATE donors SET stripe_customer_id = ?, express_pm_id = ?, express_pm_brand = ?,
                                   express_pm_last4 = ?, express_pm_saved_at = NOW(), updated_at = NOW()
                  WHERE org_id = ? AND LOWER(email) = LOWER(?) AND deleted_at IS NULL`,
                [session.customer, pmId, brand, last4, orgRowRm.id, email]);
              console.log(`[give] remembered a payment method for ${email} on ${orgRowRm.id}`);
            }
          }
        } catch (e) {
          // A gift that completed may not be turned into an error by a
          // convenience that did not.
          console.error("[give] could not remember the payment method:", e.message);
        }
      }

      if (session.mode === "setup" && session.setup_intent && event.account
          && !(await recoveryEventAlreadyProcessed(event.id))) {
        try {
          const setupIntent = await stripe.setupIntents.retrieve(session.setup_intent, {}, { stripeAccount: event.account });
          const subscriptionId = setupIntent.metadata?.subscription_id;
          const recOrgId = setupIntent.metadata?.org_id;
          const paymentMethodId = setupIntent.payment_method;
          if (subscriptionId && recOrgId && paymentMethodId) {
            // Attach the new card as the subscription's default so future
            // renewals use it, then try to pay the currently open invoice
            // right away — this is what makes "update card" feel instant to
            // the donor instead of waiting for Stripe's next scheduled retry.
            await stripe.subscriptions.update(subscriptionId, { default_payment_method: paymentMethodId }, { stripeAccount: event.account });

            const rsRows = await query("SELECT id, donor_id FROM recurring_subscriptions WHERE stripe_subscription_id=$1 AND org_id=$2", [subscriptionId, recOrgId]);
            await logRecoveryEvent(recOrgId, rsRows[0]?.donor_id || null, subscriptionId, "card_updated", event.id, {});
            // BUILD-57 — a card-update PROPOSAL completes when the setup
            // session lands (by id if our metadata carried one, else any
            // pending card_update proposal on this subscription).
            if (setupIntent.metadata?.proposal_id) {
              await run(
                `UPDATE recurring_proposals SET status='completed', completed_at=NOW(), updated_at=NOW()
                  WHERE id=$1 AND org_id=$2 AND status='pending'`,
                [setupIntent.metadata.proposal_id, recOrgId]).catch(() => {});
            } else if (rsRows[0]) {
              await run(
                `UPDATE recurring_proposals SET status='completed', completed_at=NOW(), updated_at=NOW()
                  WHERE org_id=$1 AND subscription_id=$2 AND kind='card_update' AND status='pending'`,
                [recOrgId, rsRows[0].id]).catch(() => {});
            }

            try {
              const subObj = await stripe.subscriptions.retrieve(subscriptionId, {}, { stripeAccount: event.account });
              if (subObj.latest_invoice) {
                const invoice = await stripe.invoices.retrieve(subObj.latest_invoice, {}, { stripeAccount: event.account });
                if (invoice.status === "open") {
                  // The resulting invoice.payment_succeeded event (if this
                  // succeeds) flows through the handler below and does the
                  // recovered/thank-you bookkeeping — nothing else to do here.
                  await stripe.invoices.pay(subObj.latest_invoice, {}, { stripeAccount: event.account });
                }
              }
            } catch (e) { console.error("[recovery] invoice pay-now after card update failed:", e.message); }
          }
        } catch (e) { console.error("[recovery] setup-mode checkout.session.completed error:", e.message); }
      }
    }

    // ── Refunds reverse attribution everywhere (attribution FIX) ───────────
    // A refunded online gift must move every surface BACK — campaign raised,
    // roll-up, Home hero, this-week, Reports, Finance. Because every one of
    // those is a live SUM over gift rows (never a stored counter), reversing
    // the gift row reverses them all at once. Idempotent BY CONSTRUCTION: the
    // remaining amount is recomputed from the charge itself (amount −
    // amount_refunded), so a redelivered event converges on the same state,
    // and a fully-reversed gift simply no longer resolves (no-op).
    if (event.type === "charge.refunded") {
      const ch = event.data.object;
      const accountId = event.account;
      const piId = ch.payment_intent;
      if (piId && accountId) {
        const orgRow = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
        if (orgRow.length) {
          const orgId = orgRow[0].id;
          const giftRows = await query("SELECT * FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
          if (giftRows.length) {
            const g = giftRows[0];
            const remaining = Math.max(0, ((ch.amount || 0) - (ch.amount_refunded || 0)) / 100);
            const refunded = (ch.amount_refunded || 0) / 100;
            const today = orgToday(await orgTz(orgId)); // ORG_TZ_SEAM_OK (BUILD-75)
            // MONEY-4: a refund Steward started (Record a refund) is already on
            // file as a linked negative row; Stripe's echo of it changes nothing.
            const [rec] = await query(require("../shared/numbers/refunds").REFUNDED_CENTS_PG, [orgId, g.id]);
            if (Number(rec && rec.c) > 0 && Number(rec.c) >= (ch.amount_refunded || 0)) {
              console.log(`[stripe] charge.refunded ${ch.id}: gift ${g.id}'s refund is already recorded in Steward, nothing to change`);
            } else if (remaining <= 0) {
              // FULL refund — the gift's net effect becomes zero everywhere,
              // exactly once. A refund is a fact about the money, so an active
              // receipt is auto-VOIDED (the acknowledgment no longer describes a
              // real gift), never left active; the voided record survives.
              // BUILD-27 concurrency: serialize this refund's gift/ledger mutation
              // + donor recalc under the SAME per-gift lock PUT/DELETE take, so a
              // refund landing while the same gift is being edited can't tear the
              // donor total apart from the ledger stamp (rare — the webhook is
              // idempotent on the Stripe id — but on the same recalc+stamp path).
              await withAdvisoryLock(`gift:${g.id}`, async () => {
              await withTransaction(async (client) => {
                await runTx(client,
                  `UPDATE receipts SET voided_at=NOW(), void_reason='Gift refunded via Stripe', gift_id=NULL
                   WHERE gift_id=$1 AND org_id=$2 AND type='gift' AND voided_at IS NULL`,
                  [g.id, orgId]);
                await runTx(client, "UPDATE receipts SET gift_id=NULL WHERE gift_id=$1 AND org_id=$2", [g.id, orgId]);
                await runTx(client,
                  `UPDATE pledges SET fulfilled_gift_id=NULL, updated_at=NOW()
                   WHERE fulfilled_gift_id=$1 AND org_id=$2`,
                  [g.id, orgId]);
                await runTx(client, "DELETE FROM fin_transactions WHERE gift_id=$1 AND org_id=$2", [g.id, orgId]);
                await runTx(client, "DELETE FROM gifts WHERE id=$1 AND org_id=$2", [g.id, orgId]);
              });
              // F-5: recompute the pledge this gift was paying down (reopens
              // only if the remaining payments no longer cover it).
              if (g.pledge_id) await recalcPledgePayment(g.pledge_id, orgId).catch(() => {});
              if (g.donor_id) {
                await recalcDonorSummary(g.donor_id, orgId);
                await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                  [newId("i"), orgId, g.donor_id, `Refund: $${refunded.toLocaleString()} online gift fully refunded via Stripe, gift reversed`, today]
                ).catch(() => {});
              }
              }); // end withAdvisoryLock(gift:…) — full-refund reversal serialized per gift
              console.log(`[stripe] charge.refunded ${ch.id} — gift ${g.id} fully reversed ($${refunded})`);
            } else if (parseFloat(g.amount) !== remaining) {
              // PARTIAL refund — the gift shrinks to what the org actually kept;
              // its single ledger stamp shrinks with it. The cover-fee portion is
              // capped at the new amount so net attribution never goes negative.
              // An issued receipt is deliberately NOT auto-edited (a receipt is a
              // legal record of what was sent) — the existing receipt_mismatch
              // queue surfaces it for a human, same as a manual gift edit.
              // BUILD-27 concurrency: same per-gift lock as the full-refund branch
              // and PUT/DELETE — serialize the shrink + ledger sync + recalc.
              await withAdvisoryLock(`gift:${g.id}`, async () => {
              await withTransaction(async (client) => {
                await runTx(client,
                  "UPDATE gifts SET amount=$1, cover_fee_amount=LEAST(COALESCE(cover_fee_amount,0), $1) WHERE id=$2 AND org_id=$3",
                  [remaining, g.id, orgId]);
                await runTx(client, "UPDATE fin_transactions SET amount=$1 WHERE gift_id=$2 AND org_id=$3", [remaining, g.id, orgId]);
                // NUMBERS-1: its soft credits shrink with it.
                for (const sql of require("../server/donors/donorSummary").SOFT_CREDIT_RESIZE) await runTx(client, sql, [g.id, orgId]);
              });
              // F-5: a shrunk payment may drop a pledge back below fulfilled.
              if (g.pledge_id) await recalcPledgePayment(g.pledge_id, orgId).catch(() => {});
              if (g.donor_id) {
                await recalcDonorSummary(g.donor_id, orgId);
                await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                  [newId("i"), orgId, g.donor_id, `Refund: $${refunded.toLocaleString()} of an online gift refunded via Stripe, gift adjusted to $${remaining.toLocaleString()}`, today]
                ).catch(() => {});
              }
              // MONEY-2 item 3: the unsent thank-you thanks for what the org kept (server/donors/refundDraft.js)
              await require("../server/donors/refundDraft").onPartialRefund({ query, run }, { orgId, giftId: g.id,
                cents: Math.round(refunded * 100), giftC: Math.round((refunded + remaining) * 100), day: today }).catch(e => console.error("[stripe] refund draft:", e.message));
              }); // end withAdvisoryLock(gift:…) — partial-refund adjust serialized per gift
              console.log(`[stripe] charge.refunded ${ch.id} — gift ${g.id} adjusted to $${remaining}`);
            }
          }
        }
      }
    }

    // ── BUILD-58 Part 3 — DISPUTES / chargebacks (the boundary drill found
    // this unhandled everywhere) ───────────────────────────────────────────
    // A dispute is not a refund: the money is HELD pending resolution and the
    // org may win. So on creation the gift is FLAGGED and staff are alerted
    // LOUDLY (never a silent hit to the ledger a treasurer discovers at
    // year-end) — but nothing is reversed. Only a LOST dispute reverses the
    // gift the same way a full refund does; a WON dispute just clears the flag.
    // Idempotent: created is a no-op once flagged; closed converges on status.
    if (event.type === "charge.dispute.created" || event.type === "charge.dispute.updated" || event.type === "charge.dispute.closed") {
      const dispute = event.data.object;
      const accountId = event.account;
      const piId = dispute.payment_intent || null;
      if (piId && accountId) {
        const orgRow = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
        if (orgRow.length) {
          const orgId = orgRow[0].id;
          const giftRows = await query("SELECT * FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
          if (giftRows.length) {
            const g = giftRows[0];
            const today = orgToday(await orgTz(orgId)); // ORG_TZ_SEAM_OK (BUILD-75)
            const amt = parseFloat(g.amount) || (dispute.amount || 0) / 100;
            const closed = event.type === "charge.dispute.closed";
            const lost = closed && dispute.status === "lost";
            const won = closed && (dispute.status === "won" || dispute.status === "warning_closed");
            const uiStatus = lost ? "lost" : won ? "won" : (dispute.status === "under_review" ? "under_review" : "needs_response");

            await withAdvisoryLock(`gift:${g.id}`, async () => {
              if (lost) {
                // Lost — the money is gone. Reverse exactly like a full refund:
                // void the receipt, drop the ledger stamp + gift, recalc.
                // BUILD-65 Part 7: a lost dispute can be WON BACK on appeal
                // (charge.dispute.funds_reinstated). Snapshot what we're about
                // to reverse — keyed on the payment_intent — so it can be
                // restored byte-for-byte instead of staying reversed forever.
                const [rcptToVoid] = await query(
                  "SELECT id FROM receipts WHERE gift_id=$1 AND org_id=$2 AND type='gift' AND voided_at IS NULL", [g.id, orgId]);
                await run(
                  `INSERT INTO dispute_reversals (id,org_id,stripe_payment_id,dispute_id,gift_snapshot,receipt_id)
                   VALUES ($1,$2,$3,$4,$5,$6)
                   ON CONFLICT (org_id, stripe_payment_id) DO UPDATE
                     SET gift_snapshot=EXCLUDED.gift_snapshot, receipt_id=EXCLUDED.receipt_id, dispute_id=EXCLUDED.dispute_id, created_at=NOW()`,
                  [newId("drev"), orgId, piId, dispute.id, JSON.stringify(g), rcptToVoid?.id || null]).catch(e => console.error("[stripe] reversal snapshot failed:", e.message));
                await withTransaction(async (client) => {
                  await runTx(client,
                    `UPDATE receipts SET voided_at=NOW(), void_reason='Gift lost to a Stripe dispute/chargeback', gift_id=NULL
                     WHERE gift_id=$1 AND org_id=$2 AND type='gift' AND voided_at IS NULL`, [g.id, orgId]);
                  await runTx(client, "UPDATE receipts SET gift_id=NULL WHERE gift_id=$1 AND org_id=$2", [g.id, orgId]);
                  await runTx(client, "UPDATE pledges SET fulfilled_gift_id=NULL, updated_at=NOW() WHERE fulfilled_gift_id=$1 AND org_id=$2", [g.id, orgId]);
                  await runTx(client, "DELETE FROM fin_transactions WHERE gift_id=$1 AND org_id=$2", [g.id, orgId]);
                  await runTx(client, "DELETE FROM gifts WHERE id=$1 AND org_id=$2", [g.id, orgId]);
                });
                if (g.pledge_id) await recalcPledgePayment(g.pledge_id, orgId).catch(() => {});
                if (g.donor_id) {
                  await recalcDonorSummary(g.donor_id, orgId);
                  await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                    [newId("i"), orgId, g.donor_id, `Dispute LOST: $${amt.toLocaleString()} online gift charged back via Stripe, gift reversed`, today]).catch(() => {});
                }
                console.log(`[stripe] dispute LOST ${dispute.id} — gift ${g.id} reversed ($${amt})`);
              } else {
                // Created / updated / won — keep the gift, just track state.
                const firstFlag = !g.disputed_at;
                await run("UPDATE gifts SET disputed_at=COALESCE(disputed_at, NOW()), dispute_status=$1 WHERE id=$2 AND org_id=$3", [uiStatus, g.id, orgId]);
                if (won && g.donor_id) {
                  await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                    [newId("i"), orgId, g.donor_id, `Dispute WON: $${amt.toLocaleString()} online gift dispute resolved in your favor, funds reinstated`, today]).catch(() => {});
                } else if (firstFlag && event.type === "charge.dispute.created") {
                  // LOUD: a high-priority staff task + a donor timeline note. A
                  // dispute has a Stripe response deadline; silence loses it by
                  // default. (The day-view + Finance surface disputed gifts too.)
                  const due = orgToday(await orgTz(orgId), dispute.evidence_details?.due_by ? new Date(dispute.evidence_details.due_by * 1000) : new Date(Date.now() + 7 * 86400000));   // ORG_TZ_SEAM_OK (FIX-14 Part 2b)
                  await run("INSERT INTO tasks (id,org_id,title,priority,done,due,donor_id,created_by,created_by_name) VALUES ($1,$2,$3,'high',0,$4,$5,$6,$7)",
                    [newId("t"), orgId, `Payment disputed, $${amt.toLocaleString()} charged back${dispute.reason ? " (" + String(dispute.reason).replace(/_/g, " ") + ")" : ""}. Respond in Stripe before ${due} or the funds are lost.`, due, g.donor_id || null, SYS_STRIPE.id, SYS_STRIPE.name]).catch(() => {});
                  if (g.donor_id) {
                    await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                      [newId("i"), orgId, g.donor_id, `Dispute opened: $${amt.toLocaleString()} online gift was disputed via the donor's bank${dispute.reason ? " (" + String(dispute.reason).replace(/_/g, " ") + ")" : ""}: respond in Stripe`, today]).catch(() => {});
                  }
                  console.log(`[stripe] dispute CREATED ${dispute.id} — gift ${g.id} flagged + staff task ($${amt})`);
                }
              }
            });
          }
        }
      }
    }

    // ── BUILD-65 Part 7 — a dispute WON BACK on appeal (funds reinstated) ────
    // The full lifecycle, not just the loss: charge.dispute.funds_reinstated
    // means Stripe returned the money. If the gift is still live (a clean win),
    // just mark it won. If it was REVERSED by an earlier lost close, RESTORE it
    // byte-for-byte from the reversal snapshot — gift row, ledger stamp, receipt
    // — so the ledger isn't short and the donor's history isn't wrong forever.
    // Idempotent: a redelivery finds the gift already present and no-ops.
    if (event.type === "charge.dispute.funds_reinstated") {
      const dispute = event.data.object;
      const accountId = event.account;
      const piId = dispute.payment_intent || null;
      if (piId && accountId) {
        const orgRow = await query("SELECT id FROM orgs WHERE stripe_account_id=$1", [accountId]);
        if (orgRow.length) {
          const orgId = orgRow[0].id;
          const today = orgToday(await orgTz(orgId)); // ORG_TZ_SEAM_OK (BUILD-75)
          const live = await query("SELECT id, donor_id, dispute_status, amount FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
          if (live.length) {
            // Never reversed — a clean win. Just record the outcome.
            const g = live[0];
            await withAdvisoryLock(`gift:${g.id}`, async () => {
              if (g.dispute_status !== "won") {
                await run("UPDATE gifts SET dispute_status='won', disputed_at=COALESCE(disputed_at,NOW()) WHERE id=$1 AND org_id=$2", [g.id, orgId]);
                if (g.donor_id) await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                  [newId("i"), orgId, g.donor_id, `Dispute WON: $${(parseFloat(g.amount) || 0).toLocaleString()} online gift dispute resolved in your favor, funds reinstated`, today]).catch(() => {});
              }
            });
            console.log(`[stripe] dispute funds_reinstated ${dispute.id} — gift ${g.id} kept, marked won`);
          } else {
            // Reversed by an earlier loss — restore from the snapshot.
            const [rev] = await query("SELECT * FROM dispute_reversals WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
            if (rev) {
              const snap = typeof rev.gift_snapshot === "string" ? JSON.parse(rev.gift_snapshot) : rev.gift_snapshot;
              await withAdvisoryLock(`gift:${snap.id}`, async () => {
                if ((await query("SELECT id FROM gifts WHERE id=$1", [snap.id])).length) return; // already restored
                snap.dispute_status = "won";
                // Re-insert the gift verbatim (every column the reversal froze).
                // REDTEAM-2: each column a quoted name, each value bound (server/db/sql.js).
                const cols = Object.keys(snap).filter(k => snap[k] !== undefined);
                await run(sql`INSERT INTO gifts (${sql.join(cols.map(k => sql.ident(k)))}) VALUES (${sql.join(cols.map(k => sql`${snap[k]}`))}) ON CONFLICT (id) DO NOTHING`);
                // Re-stamp the ledger through the ONE ledger helper (same as the
                // online-gift path); idempotent on gift_id.
                try {
                  const ledgerG = await ensureOrgLedger(orgId, { heal: true });
                  const [dn] = await query("SELECT name FROM donors WHERE id=$1", [snap.donor_id]);
                  await run(
                    "INSERT INTO fin_transactions (id,org_id,date,description,vendor_donor,amount,type,account_id,fund_id,donor_id,source,gift_id,created_by,created_by_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (gift_id) WHERE gift_id IS NOT NULL DO NOTHING",
                    [newId("ft"), orgId, snap.date, `Gift from ${dn?.name || "Donor"}`, dn?.name || "",
                     snap.amount, "income", ledgerG.contribAcctId, snap.fund_id || ledgerG.genFundId, snap.donor_id, "online", snap.id, SYS_STRIPE.id, SYS_STRIPE.name]);
                } catch (e) { console.error("[stripe] reinstate ledger stamp failed:", e.message); }
                // Un-void + re-link the receipt that was voided on the loss.
                if (rev.receipt_id) await run("UPDATE receipts SET voided_at=NULL, void_reason=NULL, gift_id=$1 WHERE id=$2 AND org_id=$3", [snap.id, rev.receipt_id, orgId]).catch(() => {});
                // Reopen the pledge link if this gift fulfilled one.
                if (snap.pledge_id) {
                  await run("UPDATE pledges SET fulfilled_gift_id=$1, updated_at=NOW() WHERE id=$2 AND org_id=$3", [snap.id, snap.pledge_id, orgId]).catch(() => {});
                  await recalcPledgePayment(snap.pledge_id, orgId).catch(() => {});
                }
                if (snap.donor_id) {
                  await recalcDonorSummary(snap.donor_id, orgId);
                  await run("INSERT INTO interactions (id,org_id,donor_id,type,note,date) VALUES ($1,$2,$3,'note',$4,$5)",
                    [newId("i"), orgId, snap.donor_id, `Dispute WON on appeal: $${(parseFloat(snap.amount) || 0).toLocaleString()} online gift reinstated: the reversed gift, ledger entry and receipt were restored`, today]).catch(() => {});
                }
                await run("DELETE FROM dispute_reversals WHERE org_id=$1 AND stripe_payment_id=$2", [orgId, piId]);
                console.log(`[stripe] dispute funds_reinstated ${dispute.id} — gift ${snap.id} RESTORED ($${snap.amount})`);
              });
            } else {
              console.error(`[stripe] dispute funds_reinstated for ${piId} but no gift and no reversal snapshot — manual review needed`);
            }
          }
        }
      }
    }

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
      if (invSubId && !(await recoveryEventAlreadyProcessed(event.id))) {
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
            // Previously active/recovered/canceled — this is a genuinely new
            // failure cycle, so restart the dunning cadence from day 0.
            await run(
              `UPDATE recurring_subscriptions SET
                 status='past_due', failure_count = failure_count + 1,
                 first_failed_at = NOW(), last_failed_at = NOW(),
                 recovered_at = NULL, canceled_at = NULL,
                 dunning_step = 0, next_dunning_at = NOW(),
                 amount = COALESCE(?, amount), interval = COALESCE(?, interval),
                 stripe_customer_id = COALESCE(?, stripe_customer_id),
                 updated_at = NOW()
               WHERE stripe_subscription_id=?`,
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
                 amount = COALESCE(?, amount), interval = COALESCE(?, interval),
                 stripe_customer_id = COALESCE(?, stripe_customer_id),
                 updated_at = NOW()
               WHERE stripe_subscription_id=?`,
              [amount, interval, inv.customer || null, invSubId]
            );
          }
          await run("UPDATE donors SET stripe_subscription_status='past_due' WHERE id=? AND org_id=?", [donor.id, org.id]);
          await logRecoveryEvent(org.id, donor.id, invSubId, "payment_failed", event.id, { amount, invoiceId: inv.id });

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
                entityType: "subscription", entityId: invSubId,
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
        const existingRows = await query("SELECT * FROM recurring_subscriptions WHERE stripe_subscription_id=?", [invSubId]);
        // BUILD-57 §2a (real-Stripe finding): customer.subscription.updated
        // does NOT fire at creation, so the roster's "next charge" stayed
        // NULL until some later mutation. Every real subscription invoice
        // carries the paid-through period on its line — sync it here, the
        // event that fires on every cycle including the first.
        const paidThrough = inv.lines?.data?.[0]?.period?.end || null;
        if (existingRows.length && paidThrough) {
          await run("UPDATE recurring_subscriptions SET current_period_end=to_timestamp(?), updated_at=NOW() WHERE id=?",
            [paidThrough, existingRows[0].id]).catch(() => {});
        }
        // BUILD-45 R-3: a PAUSED schedule that charges again means Stripe's
        // pause_collection auto-resume (resumes_at) fired — flip it active and
        // clear the pause bookkeeping. Not a "recovery" (no failure cycle).
        if (existingRows.length && existingRows[0].status === "paused") {
          const rsP = existingRows[0];
          await run(
            `UPDATE recurring_subscriptions SET status='active', paused_at=NULL, resume_at=NULL, updated_at=NOW() WHERE id=?`,
            [rsP.id]);
          await run("UPDATE donors SET stripe_subscription_status='active' WHERE id=? AND org_id=?", [rsP.donor_id, rsP.org_id]).catch(() => {});
          await portalTimeline(rsP.org_id, rsP.donor_id, "Portal: paused recurring gift auto-resumed on schedule", "recurring_autoresume").catch(() => {});
          await logRecurringChange(rsP.org_id, rsP.id, rsP.donor_id, "resumed",
            { newAmount: rsP.amount != null ? parseFloat(rsP.amount) : null, interval: rsP.interval, actor: "system" });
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
              await sendRecoveredThankYouEmail(org, donor, rs);
            }
          }
        }
      }
    }

    if (event.type === "customer.subscription.updated") {
      const sub = event.data.object;
      if (!(await recoveryEventAlreadyProcessed(event.id))) {
        const existingRows = await query("SELECT * FROM recurring_subscriptions WHERE stripe_subscription_id=?", [sub.id]);
        if (existingRows.length) {
          const rs = existingRows[0];
          // Stripe's subscription.status is the source of truth for whether
          // billing itself thinks things are healthy; our own status also
          // tracks the dunning lifecycle (recovering/recovered), which Stripe
          // has no concept of. invoice.payment_succeeded above is the primary
          // path for flipping past_due->recovered (and sends the thank-you
          // email) — this is a safety net for the rare case Stripe's own
          // retry resolves things without that event landing first, so it
          // only updates bookkeeping/logs, never re-sends the thank-you.
          if (sub.status === "active" && ["past_due", "recovering"].includes(rs.status)) {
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
                  await sendRecoveredThankYouEmail(orgT, donorT, rs);
                }
              } catch (e) { console.error("[recovery] safety-net thank-you failed:", e.message); }
            }
          }
          const amount = sub.items?.data?.[0]?.price?.unit_amount != null ? sub.items.data[0].price.unit_amount / 100
            : sub.items?.data?.[0]?.pricing?.unit_amount != null ? sub.items.data[0].pricing.unit_amount / 100 : null;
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
          await run(
            `UPDATE recurring_subscriptions SET status='canceled', canceled_at=NOW(), next_dunning_at=NULL, updated_at=NOW() WHERE id=?`,
            [rs.id]
          );
          await run("UPDATE donors SET stripe_subscription_status='canceled' WHERE id=? AND org_id=?", [rs.donor_id, rs.org_id]);
          await logRecoveryEvent(rs.org_id, rs.donor_id, sub.id, "subscription_canceled", event.id, {});
          // BUILD-57 — the churn SPLIT, decided where the context lives:
          // a subscription that died while past_due/recovering was lost to a
          // failed card (involuntary — a technical problem); one deleted from
          // 'active'/'paused' was a choice made outside Steward (voluntary).
          // A row already 'canceled' was logged by the portal/staff cancel
          // path that initiated it — logging again would double-count churn.
          if (rs.status !== "canceled") {
            const churnKind = ["past_due", "recovering"].includes(rs.status)
              ? "canceled_involuntary" : "canceled_voluntary";
            await logRecurringChange(rs.org_id, rs.id, rs.donor_id, churnKind,
              { oldAmount: rs.amount != null ? parseFloat(rs.amount) : null, interval: rs.interval, actor: "system" });
            // An INVOLUNTARY loss gets a human too. This is the second caller
            // and it is not redundant: an org with recurring_dunning_enabled
            // off never runs a cadence to exhaust, so without this branch its
            // failed sustainers would die with nobody told. One open thread per
            // donor means the two callers can never stack.
            if (churnKind === "canceled_involuntary") {
              await openSustainerLapseThread(rs.org_id, rs.donor_id, {
                amount: rs.amount != null ? parseFloat(rs.amount) : null, interval: rs.interval, reason: "canceled_involuntary" });
            }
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
  } catch (err) {
    console.error("Webhook processing error:", err);
  }

  res.json({ received: true });
});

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

// Idempotency for every recovery webhook path: Stripe's event.id is unique
// per logical event (a redelivered attempt reuses the same id), so checking
// whether it's already been logged is enough to make each handler a safe
// no-op on a duplicate delivery — no separate "processed events" table needed
// since payment_recovery_events already logs one row per meaningful thing
// that happened, keyed by that same id.
async function recoveryEventAlreadyProcessed(stripeEventId) {
  if (!stripeEventId) return false;
  const rows = await query("SELECT id FROM payment_recovery_events WHERE stripe_event_id=? LIMIT 1", [stripeEventId]);
  return rows.length > 0;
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

  let donorRows = await query(
    "SELECT id, name, email FROM donors WHERE org_id=? AND stripe_subscription_id=?",
    [org.id, stripeSubscriptionId]
  );
  if (!donorRows.length && subscriptionMetadata?.donor_email) {
    donorRows = await query(
      "SELECT id, name, email FROM donors WHERE org_id=? AND email ILIKE ?",
      [org.id, subscriptionMetadata.donor_email]
    );
  }
  return { org, donor: donorRows[0] || null };
}

// Short "you're all set" note — a warm confirmation, not another ask.
// TRANSACTIONAL (W-4): rides the same policy as dunning.
async function sendRecoveredThankYouEmail(org, donor, subscriptionRow) {
  const decision = await donorMailDecision("recovered_thankyou", donor.email, org.id, { donorId: donor.id });
  if (!decision.send) return;
  const dfName = await donorFacingOrgName(org.id, org.name); // W-2 white-label
  const hi = String((await import("../shared/greeting.js")).greetingLine(donor, { word: "Hi" }))   // POLISH-4: the one opening line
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
        _stewardKind: "recovered_thankyou", _stewardWhat: "Card-worked thank-you",   // SEND-GATE-2: its own switch
      });
      if (sendErr) console.error("[dunning] recovered-email send error:", sendErr.message);
    } catch (e) { console.error("[dunning] recovered-email resend error:", e.message); }
  }
}

// ── BUILD-101 Part 4 — A MEMBERSHIP BOUGHT ONLINE ─────────────────────────
// The ONE step that turns an online membership payment into a membership. It
// is keyed on the GIFT: the payment event and the checkout event for a new
// auto-renewing membership arrive in either order, and whichever gets here
// second finds the gift already carries its membership and does nothing. A
// person who already holds a membership is RENEWED (from the old expiry);
// anyone else joins.
async function attachOnlineMembership({ orgId, donorId, levelId, giftId }) {
  await MB_READY;
  if (!giftId || !levelId) return null;
  const [level] = await query(`SELECT * FROM membership_levels WHERE id=? AND org_id=?`, [levelId, orgId]);
  if (!level) return null;
  return withAdvisoryLock(`membership-gift:${orgId}:${giftId}`, async () => {
    const [done] = await query(`SELECT id FROM memberships WHERE org_id=? AND gift_id=?`, [orgId, giftId]);
    if (done) return { membershipId: done.id, duplicate: true };
    // The benefits split rides the gift (the webhook set it from the level it
    // re-read; this makes sure of it for a gift written before the level was known).
    const fmv = mbCents(level.fmv) / 100;
    await run(`UPDATE gifts SET quid_pro_quo_value=LEAST(amount, ?), quid_pro_quo_desc=?, deductible_amount=GREATEST(0, amount - ?)
                WHERE id=? AND org_id=? AND quid_pro_quo_value IS NULL`,
      [fmv, MB.quidProQuoDescription({ levelName: level.name, benefits: level.benefits || [] }), fmv, giftId, orgId]);
    const [cur] = await query(`SELECT id FROM memberships WHERE org_id=? AND donor_id=? AND status IN ('active','grace')`, [orgId, donorId]);
    const r = cur
      ? await renewMembership({ orgId, membershipId: cur.id, levelId: level.id, existingGiftId: giftId, paymentMethod: "Card",
                                source: "online", who: SYS_STRIPE })
      : await enrollMembership({ orgId, donorId, level, existingGiftId: giftId, paymentMethod: "Card", source: "online", who: SYS_STRIPE });
    return { membershipId: r.membership.id };
  });
}
}

// The order they mount in: each after the ones it reads.
const BEFORE = [
  "../server/webhooks/resend",
  "../server/webhooks/paypal",
  "../server/webhooks/steward",
  "../server/webhooks/unsubscribe",
  "../server/webhooks/mailchimp",
  "../server/webhooks/stripe/connect",
  "../server/webhooks/inbound",
];
function mountAll(ctx) {
  const shared = Object.assign({}, ctx);
  for (const m of BEFORE) Object.assign(shared, require(m).mount(shared));
  mount(shared);
}

module.exports = {
  routers, mount: mountAll,
  recordUnsubscribe: (...args) => require("../server/webhooks/unsubscribe").recordUnsubscribe(...args),
};
