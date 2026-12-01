# ORDER-3 · A signer always reaches the card step, and Steward knows before she does if it can't

Invariant: if a customer can sign an order, she can finish it: the card step works, its limits never lock out a real
signer, and when billing can't work, /health and /ops say so before any link is sent.

## Why (30 Nov, the first real order)
SW-2026-0003, a yearly order, would have crashed at the card step: prod had no `STRIPE_PRICE_R*` variables
("No Stripe price is configured for r2500 (STRIPE_PRICE_R2500_MONTHLY)"), and /health said billing was ok because
the startup check only read the price variables that existed. Jonathan made the live prices by hand that night. The
staging run that followed found three more: the order page locked a signer out after a few reloads, a failed card
step read "Internal server error", and Billing named two different bands two lines apart.

## What changed
- **Billing readiness** (`server/billing/readiness.js`). Every band in `shared/pricing.js`: its monthly, yearly and
  setup variables are set, each resolves in Stripe, is active, in dollars, at pricing.js's amount (yearly =
  ANNUAL_MONTHS × monthly, per year), the band's product can be found, and the key is live on prod and test on
  staging and accepted. Any miss: `/health` billing `ok: false` with `missing` (variable names) and one `sentence`;
  /ops → Ship shows the line (brass, not red: red is only for a destructive confirm); Send to sign, the order
  create and the order's Send refuse with that sentence. At boot and every hour. Stripe out of reach is `ok: null`
  ("couldn't reach Stripe"), never a refusal. Not run automatically in a test run (TEST_MODE): suites ask
  `/admin/billing-diagnostic`, so a suite's own mock can't leave a refusal behind for the next.
- **The product by its own name** (`server/billing/bandProduct.js`): `STRIPE_PRODUCT_<BAND>` when set, else the band's
  lookup keys (`steward_<band>_*`, which `scripts/ops/stripe-live-prices.js` puts on every price), else its product
  metadata. An order's Checkout (and a custom-priced start link) no longer reads the monthly variable. A band-priced
  start link still sells the band's monthly price, as before. Staging needs no product variable (its prices carry the
  lookup keys; checked 1 Dec with the new check under `railway run`).
- **The order link's limits** (`server/onboard/cardStep.js`): the page load and the PDF download no longer go through
  the sign-up limiter (5 an hour per IP); the app-wide per-IP ceiling still covers them. The sign / card-step POST is
  limited per order token, 20 an hour, and its 429 says when and, once signed, that her signature is saved.
- **The card step's failure page**: any error after she signed answers 503 with "Your signature is saved. We couldn't
  open the card step just now. Try again, or Jonathan will follow up today.", her signature in the body, and the page
  moves to the card step with **Try again**. `start_links.card_step_failed_at` / `card_step_error` mark it; /ops →
  Onboarding → Stuck lists it at once (rule `card_step`, with a note drafted for Jonathan); `opsAlert` emails Jonathan
  only, once an hour per order. Success clears the mark.
- **One plan line** (`shared/pricing.js planLine`): on a signed order the plan is the order's (name and cadence), with
  no Band line and no band move (`priceFor` no longer computes a next band for an order); on a band price Current Plan
  and Band are the one band the price is for. Billing, Settings and /ops → Pricing read it. `assertSurfacesAgree`'s
  `billingPlan` check (`tests/lib/order3Checks.js`) holds the signed order = Billing = /ops.
- **The staging walk's order leg** (step 9, `scripts/ci/staging-walk.js`, server half `server/onboard/walkOrder.js`):
  a yearly quote, Send to sign, signed with real clicks, test card 4242 on Stripe's Checkout, then the test
  subscription is year at the quote's cents, its trial ends on the start day, $0 today, Billing agrees; then cleanup
  (cancel, delete the test customer, restore the walk org's billing columns from `staging_walk_orders.snapshot`,
  retire the order). The routes 404 off staging, without a test key, and for anyone but a walk account.

## Existing rows
None carry a bad state: no row recorded the false "ok", and no order was charged wrongly. Orders signed before this
build keep their signatures; an order whose card step failed before ORDER-3 has no `card_step_failed_at` and is not on
the Stuck list (none known on staging). Nothing to repair.

## The walk leg, after its first run on staging (1 Dec)
The first walk on main (13a5953) took the order the whole way to Stripe: Send to sign made it, the signer signed with real
clicks, Checkout opened, and cleanup put the walk org back. It failed typing the card: Stripe's hosted Checkout now puts the
card form inside its Payment Element frame behind a Card accordion, and on Start trial it shows an hCaptcha challenge to an
automated browser. The walk does not get around that. Step 9 now checks what Stripe holds for the card step instead: its page's
own words ("Then $3,990.00 per year starting December 11, 2026"), and the Checkout Session read with the test key (a
subscription, interval year, the quote's exact cents, $0 due today), plus the order's first charge day and Billing. Cleanup
also expires the open Checkout. The webhook's completion and a card actually going in stay a person's check (docs/fleet/ORDER-3.md).
