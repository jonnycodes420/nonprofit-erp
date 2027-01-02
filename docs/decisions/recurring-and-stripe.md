# Recurring gifts and Stripe

Read this when you touch Stripe Connect, the donation webhook, recurring gifts, dunning, card expiry or the Stripe mocks.

## Rules
- **Which plans are listed is one rule (FIX-89).** `recurringPlans.LISTED`, read by the page, Atlas and `recurring.csv`; a plan
  whose person is in the Trash is counted and said. What a plan charged is its charges, a removed gift included.
- **A plan that can still charge somebody in the Trash is listed (FIX-151).** Running or paused, on Recurring, with Restore and
  Cancel the plan. It is in no total, and every sentence that says a count says it is left out. Steward never cancels it or
  restores the person by itself. An erased person is never named, and their plan can only be canceled; this
  goes by erased, not by the Trash, because erasing somebody on file doesn't put them there. The mail gates read only people on
  file, so the confirm and the cancel both ask `planTold.mayTell` (Never, deceased, a dead address, sample, erased) first.
- **A plan's row outlives everything until Stripe can't charge it (FIX-161).** Its person stays in the Trash, whoever empties it,
  while it can charge (`CAN_CHARGE`), and so does somebody whose own record names a subscription Steward has no row of. A new way
  of deleting a person for good asks `server/donors/trashHolds.js` first. Steward never cancels the plan to make room.
- **A renewal of a plan Steward has no row of puts the plan back (FIX-161, `server/core/planBack.js`).** Only when Stripe's own copy
  names this organization, it is running, and it will charge again. Never two rows for one Stripe subscription. Never make the
  gift and the plan wait for each other: each writes its own, then looks. Any error in it carries `tellAgain` and answers 500, so
  Stripe tells it again, and one told again finishes what the first left undone, so every step in it is safe to do twice. Nobody
  is welcomed for it: ask `wasPutBack` in anything new that greets a first gift, a monthly giver or a member.
- **A charge is never guessed onto a plan whose Stripe customer is known and is another one (FIX-161).** Each plan has its own.
- **"Nothing has moved" is a claim about all of time (FIX-89).** It reads `everMoved.js`. A new kind of row that comes through
  a connection calls `markMoved` where it is written.
- **Never make a money-recording webhook depend on the order of sibling events.** On a new subscription
  Stripe sends `payment_intent.succeeded` before `checkout.session.completed`, at the same time. When the
  sub row is missing, resolve the donor from `pi.customer` via Stripe. (BUILD-62)
- **Flip a subscription to recovered with a compare-and-swap:** `UPDATE … WHERE status IN
  ('past_due','recovering') RETURNING`. `event.id` dedup cannot dedupe across two different event types.
  Whichever event wins does the full bookkeeping, including the thank-you. (BUILD-63)
- **Treat `customer.subscription.updated` as able to arrive before `invoice.payment_succeeded` on
  recovery.** The safety-net branch owns full recovered bookkeeping. This overrides the older "never
  re-sends the thank-you" wording in the reference text below. (BUILD-57 §2a)
- **Make `checkout.session.completed` COALESCE-backfill attribution and fund onto an existing sub row.**
  `invoice.payment_failed` can create that row first, and `ON CONFLICT DO NOTHING` then drops the
  designation. (BUILD-63)
- **Resolve a subscription charge's donor through invoice→subscription (old API) or `pi.customer`→the one
  non-canceled sub (2025+ API).** Real subscription PIs carry no `receipt_email`, no metadata and no
  `pi.invoice` on new API versions. (BUILD-57 §2a)
- **Read invoice payloads through `invoiceSubscriptionId` / `invoiceSubMetadata` / `invoiceLineInterval`.**
  Event payloads use the endpoint's API version, and retrieves use the pinned library version. The helpers read both
  (`invoice.parent.subscription_details`, `current_period_end` on items). (BUILD-57 §2a)
- **Reprice with `price_data.product` from `ensureRecurringGiftProduct()`.** `product_data` is
  Checkout-only, and Checkout's auto-created product is inactive and immutable. (BUILD-57 §2a)
- **A plan's organization outlives it (FIX-162).** The plan charges from the org's own Stripe account until somebody
  cancels it, so an org that ever connected Stripe is archived, never deleted. Steward never cancels a plan to make room for one.
- **Pass `{stripeAccount}` as the third argument on every connected-account retrieve.** stripe-node 22 does
  not detect it in the params position. (BUILD-57 §2a)
- **Change Stripe first on every recurring mutation, holding an advisory lock per subscription.** If Stripe
  fails, the mutation fails. Never record a schedule change while Stripe keeps charging.
  (BUILD-45, BUILD-57)
- **Change a running plan only through `server/give/planChanges.js change()`.** Your page, the portal, staff, a confirmed
  proposal and automatic renewal all do. One at a time per plan, read again inside the lock, held against what the page showed, Stripe
  first, then the row, its history, the timeline and the log in one transaction. Already as asked is "saved" and writes
  nothing. Nobody is told "you won't be charged" unless Stripe agreed. (FIX-199)
- **A donor's own change says whose gift it is** (`want.mine`), and that is read again inside the lock: a gift that moved to
  somebody else, or a page that shows an old amount, state or charge day, saves nothing. (FIX-199, PR 2)
- **A skip is a pause that ends at the next charge**: the same Stripe pause, shown as "Skipping Jan 3, next Feb 3". Nothing is
  skipped once that charge is on its way. (FIX-199, PR 2)
- **A stop is now, in Stripe too** (`subscriptions.cancel`, never `cancel_at_period_end`), and its unpaid invoice is voided.
  A pause voids the unpaid invoice first; if it can't, the gift isn't paused. (FIX-199)
- **A late message never brings a stopped or paused plan back.** Money that still comes is a gift and a task for staff. A
  paused plan runs again only when Stripe, asked, says the pause is over. A change whose answer never came waits in
  `pending_change` and `settlePlanChanges` finishes it. (FIX-199)
- **A late payment is tried on a new card only through `newCard()` in `server/give/planChanges.js`,** and only while the
  gift is running in Steward and in Stripe. It takes the plan's own lock, so a Stop or a Pause pressed first always wins. A
  paused gift keeps the card and is charged nothing; a stopped one keeps neither. Stripe can't say: nothing is paid and the
  message is asked for again. The payment itself unanswered: never asked for twice. "Paused in Stripe" is
  `pause_collection` or the status `paused` (`pausedThere`). It holds the lock for less than `WAIT_MS`. (FIX-235)
- **Turn every staff action that can move money into an invitation (`recurring_proposals`):** create, amount,
  frequency, card. Pause, resume, cancel and fund are staff-direct. Staff never touch card data. (BUILD-57)
- **Keep staff cancel free of the `checkWriteAccess` gate.** A donor asking to stop is never blocked, and a
  cancel cannot take money. (BUILD-57)
- **Send every staff-side change to a gift somebody already has through `sendRecurringDonorEmail`, which checks no
  suppression flag.** A pause, a cancel, a fund, a lower amount and a new card reach everybody. Test that it cannot be
  suppressed, not only that it fires (`tests/fix125-no-ask.test.js` §9). (BUILD-57)
- **A proposal for more money is an ask, and every mark stops it.** New, or takes more in a year than today
  (`proposalAsks`, `server/shared/askRule.js`): it goes as `recurring_proposal`, is refused before it is saved, and the
  reminder asks again. The reconnect note (`reconnect`) is an ask too: its list, its send and `sendOne` all ask
  `askRefusals`. A proposal still follows the "Monthly gift changed" switch; a reconnect note goes on her press. (FIX-159) The screen asks the same rule when somebody is picked
  (`GET /recurring/proposals/check`, a read); Send asks again and refuses as before, so a failed check holds nobody up. (FIX-290)
- **Write `recurring_change_log` at every mutation site and decide the churn split at write time.** A delete
  while past_due/recovering is involuntary. A delete from active/paused is voluntary. The deleted-webhook
  skips rows already canceled. (BUILD-57)
- **Log an external amount change from `subscription.updated` only when old and new differ.** Steward's own
  paths sync `recurring_subscriptions.amount` first, so they never double-log. (BUILD-57)
- **Stamp `gifts.recurring_subscription_id` only when the charge resolves a subscription.** Older gifts stay
  NULL and are never guessed. (BUILD-57)
- **Take a renewal's attribution (campaign, page, fund, membership level) from the sub row stamped at
  checkout.** If two or more subs disagree, attribute nothing. (attribution FIX, BUILD-56, BUILD-101)
- **Classify dunning, recovery, card-expiry and recurring-change mail as transactional in
  `DONOR_MAIL_POLICY`.** It ignores the marketing opt-out but honours bounced/complained and `deceased`. This
  overrides the reference text's "skips if suppressed". (BUILD-58 W-4)
- **Log `dunning_sent` only after a real delivery.** A failure retries and logs nothing. A refusal logs
  `dunning_skipped`. (BUILD-58 W-4)
- **Detect expiring cards by a poll (`processCardExpiry`), not a webhook.** `customer.source.expiring`
  never fires for PaymentMethod integrations. (card recovery, 2026-09-11)
- **Read the card with one Stripe call per sub, expanding both `default_payment_method` and
  `customer.invoice_settings.default_payment_method`.** A failed read stamps `card_checked_at` and never
  blanks the stored card. (card recovery, 2026-09-11)
- **Send one expiry notice per card per expiry, stamped with the expiry period (`YYYY-MM`) after
  delivery.** Never stamp a send date. (card recovery, 2026-09-11)
- **A card the bank updated is shown, not only stored** (PARITY-4). Each update writes a
  `card_auto_updated` recovery event and a timeline note ("Card updated by the bank, ends 4242, exp
  09/29"), and Recurring counts them through the one `cards-auto-updated` figure source (monthly gifts
  still giving, at their monthly amount). It depends on the card network and the org's own Stripe account.
- **What we say about the card updater, exactly** (HONEST-4 item 4, from docs.stripe.com/payments/cards/overview,
  read 28 Nov 2026). Stripe works with the card networks to update a saved card when the bank replaces it
  (expired, lost or stolen) and tells us with `payment_method.automatically_updated`. It only works where the
  issuing bank takes part. Stripe says that is widely supported in the US, covering most American Express,
  Visa, Mastercard and Discover cards issued there. Support outside the US varies by country, and nobody can
  tell in advance which cards will be updated. It does not cover a closed account with no replacement card,
  a bank that doesn't take part, or a card that is not saved. A card whose brand changed (Visa to Mastercard)
  needs the donor's new agreement before it is charged again. So the claim is "when the bank reissues a card,
  most US cards update by themselves, and Recurring Health shows each one". Never say "cards never fail" or
  "every card". Recurring Health shows "Cards updated by the bank this year: N" (the rows open), and each
  recurring gift's card line says when its card was last updated and by whom: the bank (`card_auto_updated`)
  or the donor through the update link (`card_updated`). `server/give/cardLine.js`.
- **Handle `payment_method.automatically_updated` by storing the new card and clearing
  `card_expiry_notified_for`.** Without it, the sweep emails donors whose card the network already fixed.
  (card recovery, 2026-09-11)
- **Open a Thread via `openSustainerLapseThread` when automation gives up:** on cadence exhaustion AND on
  involuntary `subscription.deleted`. A voluntary cancel gets nothing. (card recovery, 2026-09-11)
- **Show expiring cards separately from at-risk money.** Never fold `expiringCount`/`mrrExpiring` into
  at-risk. (card recovery, 2026-09-11)
- **Stripe's messages take turns (FIX-157).** `POST /stripe/webhook` checks the signature, then handles each message in the
  `onlineGifts` line (`server/shared/places.js`), across all organizations; one that waits holds no database connection. A gift's
  receipt and its gift alert go through a second line, `afterGifts`, so a slow email service never holds up the saving of gifts.
  Work in either line keeps one connection while it asks for another. A message that keeps two (a declined card) takes two places.
  Before a handler takes a lock inside a lock, make it one lock (`withPersonLock` is re-entrant; an online renewal does this) or give
  it two places. New work that follows a gift and takes a lock goes in `afterGifts`.
  `tests/fix157-giving-rush.test.js` counts what each message keeps and goes red on the next one that keeps too many.
- **A payment that names nobody may be from a link Steward made (FIX-323).** The payer is on the Checkout Session, so the webhook asks Stripe for it
  (`linkPayer.js`). The payer's email decides whose gift it is, never who the link was made for. Never put a donor's email on a link's payment.
  The payment can be told before its checkout is finished: that answers 500, and `checkout.session.completed` is a second door to the same path.
  A test's stand-in payment on a link carries no `receipt_email` and no `donor_email`, because Stripe's doesn't.
- **No email, and no change sent to Stripe, is waited for inside `onlineGifts` (FIX-157).** Either can take minutes, and everybody's
  gifts wait behind it. Emails go in `afterGifts` (the receipt, the ticket, the "your card worked" note, a failed card's task). A
  changed card (`checkout.session.completed` in `setup` mode) takes no place at all.
- **A payment that couldn't be saved answers 500, so Stripe tells it again (FIX-157).** Only `payment_intent.succeeded`, and a finished checkout on a Steward link (FIX-323). A gift already
  saved answers "duplicate" the next time. A lookup that failed is not "nobody": when Stripe can't be asked whose charge it is, the
  payment answers 500; when Stripe says there is no such customer, it answers 200. The other kinds still answer 200 to an error:
  check that one is safe to run twice before you change that.
- **A read of Stripe in the webhook has ten seconds (FIX-157)**, through `quickReads` (`server/webhooks/stripe/reads.js`). Changes sent
  to Stripe have no such limit, and are never given up on half way.
- **An online gift is dated the day it was paid (FIX-157):** `sameGift.paidOn`, Stripe's `event.created` in the organization's time zone,
  never the day the message is handled. "Same gift?" asks about that day too.
- **Declare every handled event type in `stripeEvents.js`.** `tests/webhook-manifest.test.js` fails in both
  directions, and `/health.webhookSubscriptions` reports the live endpoint's gaps. (BUILD-63)
- **Ask Stripe for `charges_enabled` live (`stripeChargesEnabled()`) for network approval and delisting.**
  Never trust the link-created `stripe_connected` flag. Unreachable fails safe. (BUILD-58 W-1)
- **On `charge.dispute.created`, flag the gift and open a loud staff task with the respond-by date.** The
  money is held, not reversed, until the bank decides. (BUILD-58)
- **A lost dispute is a refund row under the gift, named `dispute:<id>`, for what the bank kept (FIX-207).** The gift is never deleted.
  A dispute's message only says that something changed: `server/webhooks/stripe/disputes.js` reads the dispute and its charge back from
  Stripe inside the gift's lock, and `server/donors/disputeLoss.js` makes the row match. No answer from Stripe saves nothing and is a 500.
  `dispute_status` is `lost` only when nothing is left (that is what takes a gift off a year-end statement), `part_lost` when some is,
  and is worked out again with `refunded_in_full` (`refunds.js` REMARK_IN_FULL_SQL). `dispute_reversals` is only read now, for old losses.
- **A gift Stripe refunds in full, or a bank takes all of, takes its thank-you with it, in the same transaction (FIX-309, `giftThanks.cancelThanks`, which a
  person's delete runs too).** Tell `giftRemoved.removing` who and why; hold the person before the gift (`manyGifts.holdPeople`).
- **Keep `reconcileStripeVsGifts` watching both directions.** It surfaces
  `/health.reconciliation`, and a charge with no gift is an alert. An unreadable account counts in `accountsErrored`,
  never as clean. (BUILD-62, BUILD-63)
- **Recover a missed charge by redelivering its Stripe event.** The handler is idempotent on the PI id, and
  no backfill route exists. (BUILD-62)
- **Never commit live Stripe ids (acct/cus/sub/we/evt/ca) or a real donor email to the public repo.**
  Redact them to placeholders. (BUILD-63)
- **Proxy every bare backend path a donor opens in vercel.json before the SPA catch-all.** These are
  `/recurring/update-card`, `/recurring/proposal` and `/recurring/proposal/confirm`. (publicUrl FIX, BUILD-57)

### GIVE-2 — what the processor actually took
- **Read the fee off the charge's own balance transaction, never from a rate.** The webhook expands
  `balance_transaction` on `pi.latest_charge` and writes `gifts.processor_fee_amount` plus
  `processor_fee_source='stripe_balance_transaction'`. The org's configured rate is what the form
  ASKED for; this is what happened, and it is the number a bookkeeper reconciles against a payout.
  (GIVE-2 §5)
- **A fee nobody has read is not a fee of zero.** `processor_fee_amount` has defaulted to 0 since
  BUILD-89S, so `processor_fee_source` (NULL until somebody says) is what tells "nothing was taken"
  from "nobody has told us yet". `shared/giftFooting.js` is the one place that distinction is read.
  (GIVE-2 §5)
- **A Stripe read that fails costs the donation nothing.** The fee stays unstated, the method keeps
  its default, and the gift is still written. An outage in a reporting detail may not turn a
  completed payment into a 500. (GIVE-2 §5)
- **Take the payment method from the charge, never a constant.** `paymentMethod: "Card"` was
  hard-coded, so every bank transfer was recorded as a card gift in the column the deposit sheet and
  every method breakdown read. (GIVE-2 §5)
- **Store a remembered card in `checkout.session.completed`, not in `payment_intent.succeeded`.**
  The session is the only object carrying `customer`, and it arrives after the PI event, so the
  donor row already exists. (GIVE-2 §4)
- **The recovery panel's money figure is gifts, not a forecast.** `GET /recurring/recovery` opens
  every figure's rows, and the dollars figure's rows are the same gift rows every other giving total
  counts, from the day the card was fixed. (GIVE-2 §7)

## Gotchas
- **`stripe listen` forwards events one at a time, so it hides ordering races.** Prove ordering with
  `tests/webhook-ordering.test.js` (events reversed, simultaneous and redelivered). (BUILD-62, BUILD-63)
- **A Stripe mock can be wrong in load-bearing ways; the recurring layer's mock was wrong in seven.** Drill
  real test mode with `scripts/ops/build58-stripe-drill.js` and `stripe listen`. (BUILD-57 §2a, BUILD-58)
- **A test that uses an external payload must use a recorded real one.** `tests/fixtures/external/` holds only
  those, with a `_provenance` stamp. A hand-written fixture fails `external-fixture-provenance`. (BUILD-58)
- **The live donation endpoint may still lack events that Steward handles.** Check
  `/health.webhookSubscriptions.missingCount` and NEEDS-JONATHAN.md. Until `automatically_updated` is
  subscribed, the expiry sweep over-notifies. (BUILD-63, card recovery)
- **The CLI's restricted `rk_live` key returns `account_invalid` for charges on connected accounts.**
  Never infer the prod key's reach from it. (BUILD-63)
- **Local webhook suites need `STRIPE_WEBHOOK_SECRET=whsec_localtest` and `STRIPE_API_BASE` pointed at
  the mock.** On a non-default port, match `STRIPE_MOCK_PORT`/`SINK_PORT` or the failures look like product
  bugs. (BUILD-45, BUILD-98 P1)

## Where the code is
- `server.js` `app.post("/stripe/webhook")` — every connected-account event; records gifts via `recordGift`
- `stripeEvents.js` — `DONATION_WEBHOOK_EVENTS`/`BILLING_WEBHOOK_EVENTS` + `webhookEventDiff`
- `stripeKeys.js` — donation vs billing key resolution
- `processDunning`, `processCardExpiry` (+ `refreshCardsOnFile`/`notifyExpiringCards`),
  `openSustainerLapseThread`, `sendRecurringDonorEmail`, `reconcileStripeVsGifts` — server.js
- `ensureRecurringGiftProduct`, `invoiceSubscriptionId`/`invoiceSubMetadata`/`invoiceLineInterval`,
  `stripeChargesEnabled` — server.js
- `client/src/components/RecurringGiving.jsx` — `RecurringView` (Fundraising) + the Home exceptions panel
- `scripts/ops/check-webhook-subscriptions.js` — manifest vs live endpoint (read-only, prod-guarded)
- `tests/recurring-surface`, `recurring-recovery`, `webhook-ordering`, `webhook-manifest`,
  `reconciliation`, `stripe-disputes` — the suites that pin this area

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## Database tables (moved from the old "Database — key tables and columns")

### Stripe / donations
- orgs table: org_slug (text, unique), stripe_account_id, stripe_connected_at
- stripe_donations — id, org_id, amount, donor_name, donor_email, stripe_payment_intent_id, created_at, campaign_id (nullable)
- stripe_subscriptions — id, org_id, stripe_subscription_id, donor_email, amount, interval, status

### Recurring gift recovery (failed-payment dunning) — 2026-07-12
Nonprofits lose 20–30% of recurring giving to involuntary churn (expired/declined donor cards) with nobody ever noticing. This detects it, emails the donor a warm branded card-update link, surfaces revenue-at-risk to staff, and tracks recovery. Entirely about donors' recurring gifts on **connected** Stripe accounts — separate from `/billing/webhook` (Steward's own platform subscription).

- **`orgs`** — `recurring_dunning_enabled BOOLEAN DEFAULT true` (org-level kill switch), `recurring_dunning_subject`/`recurring_dunning_body` (nullable per-org template override, `{{token}}` convention matching campaign/sequence bodies; NULL = use the built-in `DEFAULT_DUNNING_SUBJECT`/`DEFAULT_DUNNING_BODY`).
- **`recurring_subscriptions`** — one row per donor subscription (health record layered on top of `donors.stripe_subscription_id`/`stripe_subscription_status`, which only ever hold `active`/`past_due`/`canceled` and can't distinguish `recovering`). Columns: id, org_id, donor_id, stripe_subscription_id (UNIQUE), stripe_customer_id, amount, interval, status (`active`\|`past_due`\|`recovering`\|`recovered`\|`canceled`), failure_count, first_failed_at, last_failed_at, recovered_at, canceled_at, dunning_step, next_dunning_at, pending_change (FIX-199). Created `active` at subscription checkout (`checkout.session.completed`, mode=subscription) so every recurring gift has a row from day one — the `invoice.payment_failed` handler falls back to inserting one on the fly for a pre-existing subscription that never went through that path.
- **`payment_recovery_events`** — append-only log: id, org_id, donor_id, subscription_id, type (`payment_failed`\|`dunning_sent`\|`card_updated`\|`payment_recovered`\|`subscription_canceled`), stripe_event_id, detail (JSONB), created_at. `stripe_event_id` is the idempotency key — every webhook handler below checks `recoveryEventAlreadyProcessed(event.id)` before doing anything, so a redelivered Stripe event is a safe no-op. Also the source of truth for recovery-rate math (recovered vs. lost, `COUNT(DISTINCT subscription_id)` per type over a trailing window — the same subscription_id can appear in both buckets across separate failure cycles over time, which is correct: it measures event-level outcomes, not one final fate per subscription).

**Webhook handlers** (added to the existing `/stripe/webhook`, connected-account events — `event.account` → org via `stripe_account_id`, donor matched by `donors.stripe_subscription_id`, falling back to the subscription's own `metadata.donor_email`):
- `invoice.payment_failed` → upserts `recurring_subscriptions` to `past_due`, increments `failure_count`, sets `next_dunning_at=NOW()` (queues the day-0 send for the dunning engine's next tick, not sent synchronously in the webhook), mirrors `donors.stripe_subscription_status='past_due'`. Distinguishes a genuinely NEW failure cycle (previous status was `active`/`recovered`; a canceled plan is never changed, FIX-199 — restarts the cadence from day 0) from Stripe's own retry of the same invoice (already `past_due`/`recovering` — bumps `failure_count` but leaves the cadence alone, since resetting it on every Stripe-internal retry would spam the donor).
- `invoice.payment_succeeded` → if the subscription was `past_due`/`recovering`, marks `recovered`, mirrors donor `active`, sends a short thank-you email (gated on `recurring_dunning_enabled`). The actual gift/renewal recording is untouched — that's the pre-existing `payment_intent.succeeded` handler, fired separately by Stripe for the invoice's underlying charge; this handler never writes to `gifts`, so there's no double-record risk.
- `customer.subscription.updated` → safety net only: if Stripe's own status flips to `active` while our status is still `past_due`/`recovering` (Stripe's own smart retry resolved it without `invoice.payment_succeeded` landing first), syncs status/logs but does **not** re-send the thank-you (that's `invoice.payment_succeeded`'s job, expected to normally arrive first). Also keeps `amount` in sync on plan changes.
- `customer.subscription.deleted` → marks `canceled` — the "lost" outcome for recovery-rate math. Mirrors donor `stripe_subscription_status='canceled'`.
- `checkout.session.completed` (mode=`setup`) → the donor's card-update flow completing (see below): hands the new payment method to `newCard()` (`server/give/planChanges.js`), which saves it as the subscription's `default_payment_method` and, only for a gift that is running, calls `stripe.invoices.pay()` once on the latest invoice if it is open (so a late donor's new card is tried now rather than at Stripe's next scheduled retry). The resulting `invoice.payment_succeeded` does the recovered/thank-you bookkeeping. (FIX-235)

**Dunning engine** — `processDunning()`, module-level async function, same shape as `processSequences()`: runs on startup (`setTimeout`, 5s) and hourly (`setInterval`), also `POST /recurring/process-dunning` (requireAuth + requireAdmin, matches `/sequences/process`). `DUNNING_SCHEDULE_DAYS = [0, 3, 7, 14]` — fixed checkpoints measured from `first_failed_at` (not "N days after the last send"), so the schedule never drifts. Selects `recurring_subscriptions WHERE status IN ('past_due','recovering') AND next_dunning_at <= NOW()`, sends via `sendDunningEmail()` (skips if `recurring_dunning_enabled=false` or the address is suppressed), advances `dunning_step`, computes the next `next_dunning_at` from the schedule. After the final step, `next_dunning_at` is set NULL and Steward stops sending — status stays `recovering` until Stripe's own retries either resolve it (`invoice.payment_succeeded`) or exhaust and cancel it (`customer.subscription.deleted`).

**Donor card-update flow (public, no login)** — `signRecoveryToken(subscriptionId, orgId)`/`verifyRecoveryToken()` mirror `signUnsubscribeToken`/`verifyUnsubscribeToken` exactly (HMAC + `timingSafeEqual`, same pattern). `GET /recurring/update-card?token=...` verifies the token, creates a Stripe Checkout Session in `mode:"setup"` on the connected account, and redirects the donor to it. **Checkout setup mode was chosen over the Stripe Billing Customer Portal** because the Portal requires its own per-connected-account configuration (branding, enabled features) across every one of Steward's connected orgs — not something Steward can provision centrally — while a setup-mode Checkout Session is fully self-contained per request. A gift that ended in Stripe gets "This gift has stopped" instead of a card page; a paused one still opens it. Success redirects to `/give/:orgSlug?card_updated=true&s={CHECKOUT_SESSION_ID}`, and the page asks `GET /give/:orgSlug/card-change?s=` once how the gift stands (`cardChangeOf()`, `server/give/cardChange.js`): running, late with what is still owed, paused, stopped, or "saving" for everything it can't tell, another organization's session included. It writes nothing and names nobody. The words are in `shared/cardChangeWords.js`, for every page that shows this answer. (FIX-235)

**Staff-facing surface**:
- `GET /dashboard/today` folds any donor with a `past_due`/`recovering` subscription into the same ranked queue (`upsertItem`, priority 85) as a `"Recurring gift failed — $X/mo at risk"` row; its action calls `POST /recurring/:donorId/resend` (requireAuth only, not requireAdmin — matches `POST /note-reminders/:id/send`, the other everyday "queue nudge" any staff member can trigger; doesn't touch `dunning_step`/`next_dunning_at`, so a manual resend never interferes with the automatic cadence).
- `GET /recurring/health` (requireAuth) → `{ activeCount, atRiskCount, mrrAtRisk, recoveredThisMonth, lostThisMonth, recoveryRate }`. Recovery rate = recovered / (recovered + lost) over a trailing 90-day window (`computeRecoveryRate()`), snapshotted daily into `metric_snapshots` (key `recovery_rate`) via the existing `snapshotMetricsForOrg()` — same reusable pattern as `stewardship_debt`/`first_touch_delay`. Dashboard.jsx shows a compact "$X/mo at risk · N donors · recovery rate Y%" card next to the funnel/next-grant tiles.
- `GET /donors/:id/recurring-subscription` (requireAuth) — per-donor health record backing the `DonorProfile` status chip (Active/Payment failed/Recovering/Recovered/Canceled) in the Gifts & Pledges tab, with a "Send card-update link" button when at-risk (isReadOnly-gated like other write buttons).

**Env vars**: `RECOVERY_SECRET` (optional — falls back to the same secret as `JWT_SECRET`/`UNSUB_SECRET` if unset; separated so the two token families can be rotated independently later without sharing a blast radius).

**Production setup required**: the Stripe Connect webhook endpoint must be subscribed to `invoice.payment_failed`, `invoice.payment_succeeded`, `customer.subscription.updated`, `customer.subscription.deleted` for connected accounts — these are new event types this feature depends on; `payment_intent.succeeded`/`checkout.session.completed` already flow, confirming Connect delivery itself is live, but the four above still need to be added to the endpoint's subscribed events in the Stripe dashboard.

Tone/scope guardrails (deliberate): auto-send is correct here (unlike milestone/stewardship drafts, which stay human-reviewed) because failed-payment dunning is transactional and time-sensitive — standard practice, not a stewardship judgment call. No gamification language anywhere in the templates (no "tier"/"level"/"badge"/"leaderboard"); this is a stewardship touch, not a collections notice. No donor-facing dashboard, login, or donor-visible history — donor-side surface is limited to the dunning/thank-you emails and the one-time card-update Checkout session (see "Strategic pivot").

- **The expiring-card screen and the expiring-card email read the same clock (NAV-1, 2026-09-30).**
  `notifyExpiringCards` (server.js) picks its candidates in UTC; the two `expiringCount` /
  `mrrExpiring` queries in `routes/give.js` used Postgres `CURRENT_DATE`, which is the DATABASE
  SESSION's timezone. Wherever that is not UTC the two disagree for the last hours of every month:
  Steward emails donors about cards the staff screen counts as zero. Production's Postgres is UTC
  so nothing had gone wrong there, which is exactly why only a non-UTC database could find it — the
  scratch Postgres is America/New_York, and `tests/recurring-recovery.test.js` went red at 20:30
  local on 30 September. Both queries now read `(now() AT TIME ZONE 'UTC')::date`. Whether the
  right basis is UTC or the ORG's own timezone (`orgTime.js`) is a real question and a later
  build's; agreeing with the email is not.

## FIX-93 · who money from Stripe belongs to (27 Dec 2026)

- **One place finds or makes the person: `server/core/onlinePerson.js`.** Every webhook asks it, inside its one lock per
  email. Live people only (not in the Trash, not erased), the address exactly (`LOWER(TRIM(email)) =`, never `ILIKE`: `_`
  is a wildcard), the oldest when two share it, and a merged record answers with the one kept.
- **Nobody is brought back from the Trash by a payment**, and their record isn't changed. The gift lands on a new person
  and counts at once. Nothing is said of an erased person.
- **A running plan is always on a live person.** Its next charge, paid or failed, moves it in one transaction with its
  change history. The gifts already recorded stay where they were.
- **What she marked in the Trash still holds.** A new person starts with every do-not mark of a record in the Trash with that
  address (the database's rule for every door since FIX-104, `people-and-records.md`), or of the plan's own person
  (`onlinePerson.js marksFor`), and one timeline line says so. Deceased is taken only from the
  same name or the plan's own person. An erased person's marks are never read.
- **A canceled plan stays canceled.** A late event about one whose person isn't on file makes nobody and changes nothing
  (`onlinePerson.js over`). A payment that really went through is still a gift on a live person; the plan doesn't move.
- **A member in the Trash who renews is still one member** (`server/memberships/trashTerm.js`). The new term follows the old one
  and points at it (`renewed_from`). Merging the two marks the earlier term renewed; the merge's Undo puts it back. Two
  memberships that aren't one renewed are still refused.
- **The Stripe card's "came through for people deleted since" opens its list** (`GET /connections/:id/removed-gifts`,
  `connectionGifts.js removedGiftRows`), by the SQL that counts the line, over the same connections
  (`cardSources`: a disconnected Stripe history too). Only a gift that arrived after its person was in
  the Trash is called out.
- **"Needs signing in again" is one answer** (`server/qbo/morningCheck.js needsSignIn`), read live by Finance, Connections
  and Home, and it wins over "nothing has moved yet".

## FIX-247 · when Stripe doesn't answer (29 Dec 2026)

- **A lost answer is never called a refusal.** One opening of a one-tap link is one payment (`server/give/oneTap.js`): every ask
  carries one key, and only Stripe's own no is said as one. The tab keeps the question until it is answered
  (`client/src/lib/oneTapKept.js`), so leaving the page never turns it into an ordinary form.
- **Every question to Stripe has a limit.** The donation client gives 10 seconds and one more try. A job that reads a long list asks
  for 30 by name (`timeout: 30000` on the call). A door that asks more than one while it holds a lock wraps them in `within`
  (`server/orgs/oneTurn.js`). No answer, a 500 or a 429 is `noWord`: never kept as a refusal, never closes a page.
- **A gift is missing only on the word of a whole, good read (FIX-273).** A silence Steward couldn't read is never a reason to call or write to
  somebody. `server/core/missedStep.js` decides who may be called late, when the step closes itself, and who can't be judged.
  `blind` says which connections can't be believed now and since when; the step, the email and Drift all ask it or the same look.
  A failure the company reports is news, not silence. A new screen or email that reads "they didn't give" asks it first.
- **A death never stops a gift; Steward says it is running** (`server/give/chargingPlans.js`, FIX-302): in the box, the sentence, one task and the profile.
