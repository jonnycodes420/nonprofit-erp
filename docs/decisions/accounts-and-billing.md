# Accounts and billing

Read this when you touch sign-in, signup, onboarding, invites, roles, super admin, Settings, or platform billing (plans, prices, the close link, the trial).

## Rules

- **A role, a plan and the records count are each named by one function (HONEST-16).** A role: `shared/viewOnly.js roleWord`
  and `ROLE_LABEL`, on Team, the setup screens, the owner pickers, /admin and the invitation. A plan:
  `shared/pricing.js planDisplayName` and `planLine`. Records: `shared/numbers/records.js`, with its sentence, and
  `recordsGap.js` says how it differs from the Donors tab. A screen never keeps its own list.
- **ACCESS-4 (2026-11-29). What the Team table says is what the server does.** `server/auth/roleRules.js`,
  run in `requireAuth` after the route matched: every `/billing` route is an admin's except the chrome's two reads
  (`/billing/status`, `/billing/donor-band`), which a non-admin gets cut to the banners' state (no price, records,
  band or card). The Major Gifts page (the pipeline board and its figures, `/proposals`, portfolios, the Top 100 and
  care plans, Room to give, screening, public filings, prospect briefs) and Giving strength need the Major gifts
  tick (`users.can_major_gifts`; in a further org only an admin has it); Home's Major gifts card is drawn only for
  them. Giving strength is taken out of every JSON answer for anyone else, and a sort by it is a 403. Engagement
  is not under the tick: the table gives staff every page but billing. A person's own asks on their profile and a
  stage change stay with staff. **Tasks' Everyone stays for staff** (this file was silent; the Team table now says
  "everyone's tasks"). Atlas refuses, in one sentence, a question about a page the asker can't open.
  `tests/access4-roles.test.js` walks the live router against the suite's own copy of these rules.
  **FIX-253.** The tick covers the same work wherever it is shown. A figure that reads `opportunities`, `portfolio_members`
  or `planned_gifts` declares `majorGifts` (`server/figures/majorGiftsRule.js`): true, a function of what was asked, or the
  reason it is open. A Top 100 place is said only to them. The Solicitations report, and any built report about proposals,
  is theirs on the page, in a file, on a dashboard and on a schedule (`server/reports/asksReport.js`). A kept answer that
  turns on a permission is kept under it (`vary`, `server/orgs/orgSummary.js`). A way to give a task to a colleague says
  when they won't see it (`server/auth/ownerSees.js`): it warns, and never stops the save.
- **ACCESS-2 (2026-11-10). A portfolio user sees their people and nobody else, decided in one door.** "Sees: Everyone /
  Only people assigned to them" is `users.sees` (home org) or `org_memberships.sees` (a further org); admins always see
  everyone. `requireAuth` runs `server/auth/portfolio.js` `gate` for a portfolio user after the route matched: every
  signed-in route is declared in `server/auth/portfolioRoutes.js` (free, param, scoped or closed) and an undeclared one is
  closed; a person (or a record hanging off one) outside the portfolio in a path parameter is swapped for an id that
  can't exist, so the route answers exactly as it does for nobody; one in a write's body is a 404. A list adds
  `visibleSql` (the one predicate: owner, or the household's primary person's owner). Somebody nobody owns is outside every
  portfolio, and `hiddenOf` is exactly everyone `visibleSql` leaves out (FIX-230). A household is theirs only when everybody
  in it is, on every surface (FIX-232; `ownHousehold`, `theirHouseholds` and `asSeen` in `portfolio.js`). What was asked of Atlas belongs to whoever
  asked it (`server/atlas/whose.js`; another product's records are stated the same way, `registerRecord`), and an edit to a
  household by a portfolio user calls `keepMine`, so nobody unowned leaves their people by it. A new signed-in route needs a
  declaration or `tests/access2-portfolio.test.js` fails; a new list of people needs `visibleSql` before it is opened.
  The Campaign cabinet preset is Staff, only assigned, `can_export` and `can_wealth` false.
- **ACCESS-2B (2026-11-11). The app asks a portfolio user's open routes and nothing else.** The list is the
  server's (`GET /me/portfolio-routes`, the live router in order plus the declarations; first match decides),
  read by `client/src/lib/portfolioRoutes.js` inside `api.js apiFetchNow`. Never hand-keep a client copy.
  A raw `fetch` to the API bypasses it, so a screen open to a portfolio user uses `apiFetch`.
- **ONBOARD-2 (2026-11-09). An onboarding stage is read from signals, never set.** The five gates
  (paper, data in, connections, kickoff, first month) live in `server/onboard/stages.js`; `org_onboarding`'s
  stage, entered_at, blockers and flags are written only by `server/onboard/board.js` `recompute`. The
  hand-typed facts are `verbal_yes_on` and `waiting_on`, and neither is a gate. A deal past its window is
  brass. Customer-facing "Getting set up" (`/onboarding/mine`) never carries the windows, the next action,
  Waiting on or MRR.
- **ONBOARD-3 (2026-11-19). Data in is "Looks right", and onboarding ends on Home, not in setup.** A new
  org's first donor file (`server/onboard/totals.js` `markDue`, from every import path, including the
  spreadsheet importer's job) makes "Does this match your old system?" (`/onboard/totals`) Home's first
  screen. Its years are `byYear.orgByYear`'s, never summed again. Looks right stamps `orgs.data_in_at`
  (Accept on a staged import no longer does), stores the figures typed (`onboard_totals_checks`), and
  writes the day-one list (`onboard_snapshots`, lapsed or lapsing by `lapse.stateSql`, once). Home then
  opens on "Your first 30 minutes" (list = `firstSession.movesInHomeOrder`, the one picker kickoff uses).
  The day-30 readout counts only day-one people with a gift dated on or after the data-in day, and says
  "gave again since you started", never "recovered". It is due only for an org in onboarding by ONBOARD-2's rule (paper, a start link or a verbal yes): a self-serve trial and an org that already had a donor file never see it (CI caught a fresh trial's Home being sent there first).
- **ACCESS-1 (2026-11-06). Roles are per org, and a viewer changes nothing.** The roles are staff,
  viewer, volunteer coordinator and admin (`shared/viewOnly.js` `ROLES`). A viewer is refused in
  `requireAuth` by method: every non-GET answers 403 `view_only` unless `shared/viewOnly.js` names it
  (Ask/Why/help/report-run, Atlas's question) or it is on the own-account list below. Widening either
  list is a decision, and `tests/access1-roles.test.js` holds its own copy so it can't happen quietly.
  A viewer can't read Team, billing (except `/billing/status`) or connections; exports follow
  `orgs.viewer_exports_off`. A person's home org is `users.org_id`; every other org is an
  `org_memberships` row with its own role. The session's org is the token's `orgId`, checked live
  against that row; read a role only through `server/auth/access.js` `liveRoleIn`, never
  `users.role`, and never re-sign a token with `users.org_id` (use `req.user.orgId`). A super-admin
  into a customer's org (any `org_kind` but demo, internal_test, fixture) gives a reason, and the
  audit row is that org's. An existing account joins another org signed in, never with a password
  typed on the invite page.
- **Somebody's own account is one list (FIX-172).** `shared/ownAccount.cjs` names every route that is only about the
  person signed in: switching, invitations, profile, password, two-factor, sessions, their own switches. The viewer's
  rule, the volunteer coordinator's and the portfolio's all read it. It matches a whole path and a method, never a
  prefix. A new `/me` route is added there, or `access1-roles` goes red.
- **Rights are the ones held in the organization you are in (FIX-172).** Ask `isAdminHere(req)`, or `liveRoleIn` for
  somebody else. A new read of `role` from the `users` row fails `access1-roles` §8 unless it is named there with a reason.
  Two-factor belongs to the person: it stays on while any organization they are in requires it by the role they hold
  there, its key is sealed with the HOME organization's id, and their profile is read by person, not by organization.
- **An organization's two-factor rule is asked at every door (FIX-172).** `needsTwoFactor(person, org, role)` in
  `server/auth/twoFactor.js`, or `needsTwoFactorIn` with ids, by the role held in THAT organization. Whatever issues a session
  or lets a request into an organization asks it first; a new door does too. `orgRequires` is the rule alone. A demo
  organization never asks, and somebody already working there stays until their next sign-in or switch.
  Setting two-factor up ends every sign-in made without it. `isSharedLogin` says whether an account is the shared demo
  login, by its home organization, never by the one they are in.
- **A sign-in is moved or ended only through `server/auth/twoFactor.js` (FIX-286)**: `moveSession`, `endSessions`,
  `whileSignedIn`, and `whileUnchanged` for one made from a password or a one-time key. What goes with it (a password, two-factor, an invitation) is written inside the same turn. And a screen asks the tab (`client/src/lib/tabSelf.js`), never the browser's shared copy, who she is and
  where: `scripts/ci/raw-write-scan.js` fails on a file that reads `npe_user` or `npe_org` itself.
- **A tab belongs to a person and an organization, and the server checks both (FIX-288)**, in `middleware/orgBound.js`. A page signs
  somebody in only through `client/src/lib/signInHere.js`, and what a person leaves in the browser says whose it is.
- **A rule that decides by address asks `server/auth/routedPath.js` (FIX-172).** One reading, the router's own, for every
  gate; nothing in `server/auth` reads `req.originalUrl`. A list that allows is exact; a list that refuses ignores capitals.
- **A staff notice follows the role held now (FIX-172).** `access.js` `mayHearGiving` is asked in `notifyUserOnce`, before
  anything is reserved, and again before a waiting notice is retried. Work that belongs to somebody whose role doesn't cover
  it goes to `firstAdmin`, so it is never left with nobody.
- **SECURE-2 (2026-10-29).** Sign-up and reset never say whether an address has an account: the
  same status, sentence and shape, the checkout link by email. Turning two-factor off takes an admin
  and emails the person. Each org has idle sign-out (15 to 480 minutes, default 60). A sign-in from
  a browser not seen before for that person emails them (sign-in mail, always on). Every file
  download is in the audit log with its row count; a staff export of more than 1,000 people needs an
  admin or `orgs.allow_staff_large_exports`.
- **SECURE-1 (2026-10-28).** Every whole-org export (`/org/export`, `/org/export/csv`, `/org/export/full`)
  is an admin's; staff see no export button. A staff reset or set-password token is stored as
  `h1:` + its SHA-256 (auth.js `resetTokenHash`), and a pre-change plaintext row matches only until
  it expires. The no-login cancel link carries a 30-day expiry; links sent before it work until
  2026-11-29. `/admin/notifications/retry` runs over every org, so it is a super admin's.
- **Keep platform billing and donation Stripe apart.** `billingStripe` (`STRIPE_BILLING_SECRET_KEY`, falls
  back) serves checkout/portal/`/billing/webhook`. `stripe` (`STRIPE_SECRET_KEY` only) serves Connect and
  donations. Never cross-wire them. (BUILD-24)
- **Store the platform customer per Stripe mode:** `stripe_customer_id` (live) and `stripe_customer_id_test`.
  `ensureStripeCustomer` touches only the current mode's column and self-heals a missing customer.
  (BUILD-24)
- **Reserve the event id in `billing_webhook_events` before any org mutation.** Ignore non-subscription
  events without reserving a row. (BUILD-24)
- **Derive the plan from the live price (`planFromSubscription` in billingPlans.js).** Use `metadata.plan`
  only as the fallback, because a Portal switch leaves it stale. (BUILD-24)
- **Never flatten Stripe's `trialing` to `active` in `customer.subscription.updated`.** Doing so erased the
  trial from Settings on a card update. (BUILD-90)
- **Send plan changes and payment updates for an existing subscription to the Stripe Customer Portal.**
  Never rebuild it. Checkout is only for a new subscription. (BUILD-24, BUILD-31)
- **Return typed billing errors, never a raw 500:** `plan_not_configured`, `plan_mode_mismatch`,
  `portal_not_configured` via `billingConfigError`. The client shows them through `billingErrorMessage`.
  (BUILD-24)
- **`shared/pricing.js` is the one price file, and every plan dollar amount lives there** (PRICING-2,
  replacing PRICING-1's `pricing.json`). Four bands by records (`BANDS`: up to 500, 501 to 1,000,
  1,001 to 2,500, 2,501 to 10,000; PRICING-3), each with a monthly price and a one-time setup fee; over 10,000 is a quote
  (`QUOTE`), with no computed price. An annual plan is `ANNUAL_MONTHS` (10) times the monthly, billed
  once a year, and is computed (`annualUsd`), never written down. The browser imports it (named
  imports only) and the server requires it; root `pricing.js` is a price-free adapter for the
  server's older callers. The arch-check `plan-prices` rule (a hard rule) fails CI on a plan's dollar
  amount anywhere else in app code or `scripts/ops/`.
- **A band's price never changes under its id. A new price is a new band id, and the old one moves to
  `HELD_BANDS`** (PRICING-3: r500 and r2500). A held plan is recognised by its own variables and Stripe
  prices, renews and shows at the price it was sold at, and its open orders and links still work. It is
  never sold to anyone new, never measured against a band and never moved. Its Stripe prices stay active.
  A door that sells a plan or moves an org onto one asks `soldTierById`, not `tierById`; the one exception is
  the org whose own plan or close link is that same held plan. A setup fee that is owed with no Stripe price
  set is refused at every door (`setupFeeOf`), never sold without it, and a close link checks its amount too.
- **The one price is `priceFor` (shared/pricing.js), read through `server/admin/priceTerms.js`
  `priceOfOrg(s)`.** Order: free until a date, then a negotiated rate (an /ops term, else a price agreed
  before PRICING-2 in `orgs.custom_price_cents`), then the quote, then an earlier plan at what Stripe
  bills (`billing_mrr_cents`), then the band. Billing, the trial reminder, the impact line, the band
  check and /ops all read it. (PRICING-2)
- **Plans sold before PRICING-2 are "Earlier plan" (`EARLIER_PLANS`).** Core, Team, Founding,
  Seed/Growth/Impact, the GTM-1a t-bands and the PRICING-1 r25000 band: recognised by the webhook through
  their env vars, never named on a screen, never sold by a close link, never measured against a band.
  An org on one pays what Stripe bills until Jonathan sets its terms on /ops. (PRICING-2)
- **Per-org terms are set on /ops → Pricing only** (`org_price_terms`): a negotiated rate, setup waived,
  free until a date, or a quote. Each row carries a reason and the actor stamp; a new term of a kind ends
  the open one, nothing is deleted. A quote gets its own Stripe prices from /ops (prices only). The
  super-admin custom-price route answers 410. No org is named in code. (PRICING-2)
- **A record is a person or organization with a gift in the last 24 months** (PRICING-2, Jonathan
  29 Nov 2026). `shared/numbers/records.js` holds the count and its `SENTENCE`: households.js PERSON
  (not deleted, sample or erased) with a money.js GIFT (above $0, not refunded in full, already dated)
  dated on or after the org's today minus 24 months, in the org's own zone; that day counts. Billing,
  the band check, /ops, the census and Billing's records-gap line read it.
- **No plan's price moves without the owner's yes, and a signed order's never moves** (FIX-293, replacing
  PRICING-2's move at the renewal). The daily job counts and takes down old notices; it raises none and calls
  nothing in Stripe. `applyAgreedBandMoves`, the one function that changes a band's price, needs
  `tier_notice_agreed_at` and no signed order (`start_links.order_json`, signed or completed), and nothing
  calls it until the note and the yes exist (FIX-293, 2 of 2). An org on a signed order isn't measured either.
- **A plan id is `<band>_<cadence>`** (`t5000_yearly`). A yearly plan's first charge is the YEARLY
  figure: read it with `planAmountUsd(plan)`, never `plan.monthlyUsd`, which is still the monthly
  number on purpose. `planInterval(plan)` is what the Stripe price-check compares cadence against.
  (GTM-1a)
- **The legacy three (Founding $199, Core $249, Team $499) do not move.** Real organisations are on
  those Stripe prices; `LEGACY_CLOSE_PLANS` and their env vars are untouched, recognised by the
  webhook for ever, and no longer offered anywhere. (GTM-1a)
- **The $1 internal price is never public, and that is enforced in three places, not one:** it is
  not in `pricing.json` (so it is not in the browser bundle at all), not in `TIERS` (so no estimate
  resolves to it and no public route can name it), and `validateCloseLink` refuses it by name. The
  one door is `POST /admin/orgs/:id/internal-test-price`, super-admin only, on an org that already
  exists. `tests/gtm1a-internal-price.test.js`. (GTM-1a)
- **Public signup is closed (ONBOARD-4, 24 Nov 2026).** `POST /public/signup` answers 410 `signup_closed` to every body, the same words, and writes and sends nothing; `/signup`, `/demo` and `/invitation` go to `/book`. Every org signs after a call, through the close link. The website shows no price: `client/scripts/no-public-prices.mjs` fails the build on a figure from `pricing.json`, a setup fee figure, the price list, or a free offer in the public output. What every plan includes is `shared/included.json`, apart from the prices. `GET /public/pricing` stays for close links and Billing; nothing public reads it. `tests/onboard4.test.js`.
- **(History, until ONBOARD-4) Public signup was a close link.** `POST /public/signup` writes a `close_links` row with
  `signup_source='public'` and hands back the same Stripe Checkout; the org, the first admin and
  the subscription are created by the same webhook, with the same thirty days from signing, the
  same seven-day reminder and the same two-click cancel. There is no second org-creation path, and
  a signup that is never paid for leaves two rows and nothing else. (GTM-1a)
- **The Agreement's prices are pricing.js's (AGREE-1).** `legal/customer-agreement.md` §2 is the one
  place a price is written by hand (a contract is fixed per version). `tests/lib/agreementTable.js`
  reads its table and record rule back against `shared/pricing.js` and `shared/numbers/records.js`;
  `assertSurfacesAgree`'s `agreement` check holds it against Billing, /ops and an open order. A price
  change is a new Agreement version in the same PR. An order shows the Agreement as it is now (version
  and sha256 in its snapshot); an order opened before a bump reloads once, then signs on the new one.
- **A click-through acceptance names a version AND a sha256.** `legal/customer-agreement.md` is
  served by `GET /public/agreement`; `customerAgreement.js` bumps `VERSION` with the document and
  `verifyVersion()` refuses a mismatch. Rows in `terms_acceptances` are append-only, carry the
  sha256 of the exact bytes served, and learn their `org_id` when Checkout completes. A signup body
  whose `termsVersion` is stale is refused rather than recorded. The document lives in `legal/`,
  not `claude/`, because `.railwayignore` excludes `claude/` — the product must have the document
  it serves. (GTM-1a)
- **A band moves only with the owner's yes** (PRICING-1). `checkRecordBand` records one row per org
  per month in `org_record_months`; ONE month over changes nothing, `bandMove.monthsOverBeforeNote`
  (2) months running raises ONE notice (`orgs.tier_notice_*`, in-app and by email) dated
  `noticeDays` (30) out. `applyAgreedBandMoves` is the only code that changes a band price: up only
  when `tier_notice_agreed_at` is set AND the date has passed; down only when the owner asked
  (`band_down_to`) AND the subscription reached renewal. Both swap the Stripe price with
  `proration_behavior: none`. Daily job `processRecordBands`. `tests/pricing1-bands.test.js`.
- **Existing deals hold.** An org with `custom_price_cents` (set in super-admin with its end date,
  `custom_price_ends_on`) is never measured against a band and never moved automatically, before
  or after that date; when it ends, a person decides. Legacy plans have no band either. (PRICING-1)
- **The setup fee is charged once, at signup, by Checkout.** A one-time price line beside the
  subscription's price, while the subscription's first charge waits for the thirty days. The
  webhook records `setup_fee_cents` / `setup_fee_paid_at` once. The first invoice
  (`billing_reason: subscription_create`) is never the first monthly charge: it carries the setup
  fee, and reading it as one ended a new org's thirty days at signing. MRR counts only recurring
  invoice lines. (PRICING-1)
- **The founding discount is a COUPON, not a price.** `Gv9E1KkK` ($50 off, code `STEWARD50`) is
  applied at checkout for any org with `orgs.founding_partner`, on whichever band they pick — a
  price could not follow an org that grew, and a founding partner would have lost what they were
  promised the day they outgrew the first band. Backfilled from `plan='founding'`. (GTM-1b)
- **The Agent's free thirty days allow 25 plans, and the cap lifts at the first charge.** Counted
  as rows in `agent_instructions` for the org, for ever — a deleted plan was still a model call, and
  refunding the allowance on delete makes a cap advisory. Refused ABOVE `agentBuildPlan`, because a
  refusal after the model answers has already spent what the cap exists to prevent. (GTM-1b)
- **Every signup emails the founder, one message per signup.** Not `opsAlert`, which dedupes by
  kind and hour: two organisations signing up in the same hour is news, not a repeat. (GTM-1a)
- **A configured price id is not a correct price.** The close link retrieves the Stripe price and compares
  the amount before minting (`plan_price_mismatch`). `GET /admin/close-links` reports `ready`. (BUILD-90)
- **Guard prices by the data and the rendered page, never by banning a string in source.** The price is
  interpolated from a number. (BUILD-90)
- **Charge first thirty days after signing, with no clauses.** `orgs.signed_at` is stamped once by the close
  link. `trialEnd.js` is the one definition. Nothing an org does, such as an import, moves the date.
  (BUILD-90)
- **Write `orgs.trial_ends_at` from Stripe's `subscription.trial_end`.** Never recompute it. (BUILD-90)
- **Checkout lands her signed in, on onboarding (FIX-32).** A NEW-org close link (public signup or
  super-admin) carries a one-time key in its `success_url` (`/signed-up?session_id={CHECKOUT_SESSION_ID}&k=`);
  `close_links.signin_key_hash` holds only its sha256. `POST /public/checkout-signin` trades key + session id
  for a session only when both match the link, Stripe says the session is `complete`, the org exists, and
  `signin_used_at` is still null (spent atomically; dead 24 hours after the link was made). Until the
  webhook has made the org it answers 202 `pending` and the page waits 30 seconds, then offers the link
  by email (`/public/checkout-signin/email`), never a bare login form. An existing-org link still lands on
  `/login`: that admin already has a password, and the key must never open an account with data in it.
  Two-step and super-admin accounts are refused the trade. Golden journey J11; `npm run status` checks the
  page and the route.
- **Bring new customers in only through the super-admin close link.** Public `/signup` redirects to
  `/invitation`. No org, user or subscription exists until `checkout.session.completed`. (BUILD-90)
- **To put an org that already exists on a plan, pass `orgId` to `POST /admin/close-links`.** Completion
  attaches to that org instead of creating one. `users.email` is globally unique. (BUILD-92)
- **Send the trial reminder once:** stamp `trial_reminder_sent_at` only after delivery, and only for an org
  with a real `stripe_subscription_id`. Its cancel link confirms on GET and cancels on POST. (BUILD-90)
- **Cancel before the first charge with `subscriptions.cancel`, and after it with
  `cancel_at_period_end`.** Assert what Stripe was told. (BUILD-90)
- **Show a manually granted plan (`hasSubscription:false`) as a manual grant.** Never open an empty Customer
  Portal for it. (BUILD-31)
- **Keep plan bands soft for core/team/founding and every tier plan (`SOFT_BAND_PLANS`).** A band is a
  conversation and thirty days' notice, never a door. If bands are ever enforced, count ACTIVE donors,
  not every record. (BUILD-24) `checkPlanLimit` answers "no limit" on records for them, because the doors compare the count; seats keep their number. (FIX-293)
- **One plan, everything included: no route, panel or tab is gated on a tier.** `orgPlanTier` returns
  `"team"` (the full CRM) for every org except `plan='portal'`, and `requireCrm` refuses only the Portal
  tier (403 `crm_not_included`). There is no `requirePlan`, no `plan_required`, no `LockedFeature`, no
  `goToPricing` and no Core-hidden tab; `tests/upgrade-checkout.test.js` scans every client file and every
  route file for them. Writes are gated by billing state (`checkWriteAccess`, 402) and nothing else.
  (FIX-32, replacing BUILD-45 F-1)
- **Keep `/auth/invite` write-ungated.** Seats are unlimited on every plan, the trial and the legacy
  Core/Team/founding prices included (FIX-32). An import may assign donors to `invite:<id>`, and they are
  held until accept. (BUILD-45, invites FIX)
- **A subscription that ends inside the free thirty days takes nothing away.** `markSubscriptionEnded`
  (webhooks.js) and the in-trial `/billing/cancel` set `subscription_status='canceled'` and
  `grace_until = trial_ends_at`, never rewrite `orgs.plan`, and `getOrgAccessState` reads a cancelled org
  whose trial end is still ahead as `full`. `/billing/status` says `trialCanceledSentence` ("Your trial
  ends Nov 6 and you won't be charged."), and the only offer is **Keep Steward**: `POST
  /billing/create-checkout {keep:true}`, which reads the plan from the org's close link and carries the
  org's own `trial_ends_at` onto the new subscription. A trialing org never sees Reactivate or a plan
  picker. After the first charge, ending a subscription is three days' grace as before. (FIX-32)
- **Stripe's $0 `subscription_create` invoice is not a payment.** `invoice.payment_succeeded` with
  `amount_paid: 0` and `billing_reason: "subscription_create"` changes nothing; it used to flip a brand-new
  org from `trialing` to `active` in the second it was born. (FIX-32)
- **The plan picker (`PlanPicker.jsx`) renders `shared/pricing.js`'s bands and nothing else.** It opens only
  for an org whose PAID subscription has lapsed. The retired Core $249 / Team $499 list is gone from the
  client. (FIX-32)
- **Enforce cross-officer visibility (all portfolios, the officer filter, bulk assign) as admin-only on the
  server.** Do not merely hide it. (BUILD-31, BUILD-36)
- **Revoke sessions by bumping `users.sessions_valid_after`** on password reset, role change or removal.
- **Whatever Steward mails to staff asks who is on the team at the moment it sends (FIX-318).** `server/auth/access.js` answers:
  `liveRoleIn` for a person, `leftTheTeam` for typed addresses, `firstAdmin` for who hears instead.
- **Leaving a team hands the open work back (FIX-318).** Both doors (removed at home, a membership ended) call `server/org/handBack.js`: open
  steps, then open tasks, then donors go into nobody's name. Free a step before its line in Tasks, which follows it by trigger.
  `requireAuth` checks it through a 30s cache. `requireAdmin`/`requireSuperAdmin` read live. (BUILD-38)
- **Verify two-step codes with `totp.js`; accept a code at most once (`users.mfa_last_counter` advances
  atomically).** The secret is sealed with `secretBox`. An unset `STEWARD_CREDENTIAL_KEY` gets 503.
  (BUILD-98 P8)
- **Give an admin without two-step a setup-only session when `orgs.require_admin_mfa` is on.** It reaches
  only `/me/mfa`, `/me/mfa/setup` and `/me/mfa/enable`. The org rule refuses to lock out its own admin.
  It is default off. (BUILD-98 P8)
- **`GET /org/export/full` finds org tables from `information_schema`.** It withholds secrets by column
  name, is admin only, and is never write-gated. A lapsed org can always leave. (BUILD-98 P8)
- **Default "already welcomed" (`users.welcomed_at DEFAULT NOW()`).** `/auth/register-org` sets it NULL by
  name, so fixtures and existing users are never greeted. (BUILD-94)
- **Pass `provisioned:true` to `/auth/register-org` when creating an org for someone.** It is born with mail
  off and marked as fiction. (INCIDENT-2026-09-22-outbound-email.md)
- **Provision the ledger at birth on every org-creation path through `ensureOrgLedger`.** The paths are
  register, register-org, network signup and the close link. (BUILD-58 W-3)
- **Compute setup-checklist items live from org data.** Only the dismissal is stored
  (`orgs.setup_card_state`). The `team` item is on every org now that there is one plan. (BUILD-35, FIX-32)
- **Show a setting's payoff on one screen, or cut the setting from the UI** while keeping the data model.
  (BUILD-31)
- **Make the first login a non-dead-end for every tier.** `tests/first-login-matrix.test.js` is a data
  table, and a plan literal without a row fails. (BUILD-58 W-2)

### ADMIN-CLEAN: what an org is, and what it really pays

- **Every org has one kind** (`orgKind.js`): customer, prospect_trial, demo, internal_test, fixture. A kind set in
  /admin (`orgs.org_kind`) wins; otherwise `inferKind` reads it from facts and gives the reason. Read the kind from
  that module; never re-derive "is this a real customer" from status or plan.
- **The console counts customers and prospect trials only, never archived ones.** MRR is `orgs.billing_mrr_cents`
  (the live Stripe subscription's monthly amount, written by the billing webhook), never a plan's list price.
- **Delete is only for an org with nothing real in it**: no Stripe subscription, no `platform_payments` row, no
  non-sample donor, no signed order or agreement (`order_signatures`, `start_signatures`), no Kind of Demo, and no Stripe
  account it ever connected (`stripe_account_id`, which Disconnect keeps; never `stripe_connected`). Anything else is archived (`archived_at`), which is reversible. Delete asks twice.
- **The rule and the delete are one file, `server/core/removeOrg.js` (FIX-162)**, read by the console and by
  `admin-clean.js`. The reasons are read again inside the delete's transaction with the org's row locked.
- **A delete is whole or nothing (FIX-162).** One transaction. The tables come from the database, never from a list. What
  outlives an org is named there: `fin_audit_log`, its redacted copies, `erasure_records`, `sample_data_audit`. A new
  append-only table with an `org_id` joins that list, or no org that has a row in it can be deleted. A refused or
  unfinished delete never archives the org by itself.
- **No billing mail to a demo, internal test or fixture org** (`mailPolicy.NOT_BILLED_KINDS`).
- **An org is a demo only if its Kind is Demo (FIX-50).** Ask `orgKind.isDemoOrg(org)` (select `org_kind`) or
  `orgKind.demoOrgSql(alias)`; never read `is_demo_org`, an id list or the name. The flag is a copy of Kind kept by
  the trigger in `orgDemoMigration.js`. The guess (`inferKind`) never says Demo. The super-admin Demo switch sets Kind.
- **Prod cleanup is `scripts/ci/admin-clean.js`, run by Jonathan**, dry run first. It never merges duplicates and never
  writes `org_b72demo` or `org_creo`.

### FIX-AUTH — a revoked session is refused, and the client acts on it
- **A 401 on a request that CARRIED a token is an unusable token, whatever the server calls
  the reason.** `client/src/api.js` decides on the status and the token, never on a list of
  codes. It held an allowlist of three and `requireAuth` returns six, so `session_revoked`,
  `user_not_found` and `account_deactivated` cleared nothing and redirected nowhere: the app
  sat on "Failed to connect" with a Retry that could not work. The codes now choose only the
  WORDING, and an unknown one falls through to a general sentence. (FIX-AUTH)
- **A sign-out is not an outage, and `leavingForLogin()` is checked BEFORE the
  `loadErr||!data` branch in `App.jsx`.** The 401 starts the navigation to `/login` and then
  throws; that throw landed in `loadData`'s catch and painted the outage screen over a
  redirect already on its way. (FIX-AUTH)
- **`sessions_valid_after` is a security control, so the client honouring it is pinned**
  (`tests/auth-revocation.test.js`): every 401 `auth.js` can return is typed and reachable, a
  revoked session and a removed account really are refused end to end, and there is no
  allowlist left to fall behind. (FIX-AUTH)

### The demo request form (LANDING-2, FIX-13; moved from BLOCKED-landing-2.md by FIX-19)

- The marketing site's `/demo` form posts to `POST /lost-and-found/lead` (routes/billing.js)
  with `ref: "book-a-demo"`. The row lands in `lost_and_found_leads`, which super admin's
  Lost & Found view reads, with source `book-a-demo`.
- Every field is picked out of the body by name: name, email, organization, ref, and (since
  FIX-13) `org_size` and `current_system`. Never a spread.
- The route emails Jonathan only (`FOUNDER_EMAIL`, reply-to set to the person). The person who
  asked is never emailed. A demo request is named one in the subject and body; the "ran the
  audit" sentence is for audit leads only.

## Gotchas
- **`ADD COLUMN IF NOT EXISTS … DEFAULT x` does nothing when the column exists, including the default.**
  Follow it with `ALTER COLUMN … SET DEFAULT`. (BUILD-94)
- **`orgTz(orgId)` returns an object, and passing it to `Intl` throws.** Use `orgTzName()`. (BUILD-90)
- **`tests/invitation-only.test.js` deliberately scans comments for retired prices.** Never write an old
  price into a comment. Other source-grep guards strip comments. (BUILD-90)
- **A test/live mismatch between the billing key and the `STRIPE_PRICE_*` ids surfaces as
  `plan_mode_mismatch`.** Check `/health.billing` or `GET /admin/billing-diagnostic`. (BUILD-24)
- **The Customer Portal must be configured in the same mode as the key and prices, with plan switching
  on.** Otherwise it opens but offers no switch. (BUILD-24)
- **The close-link suites need `STRIPE_BILLING_API_BASE` (mock on `BILLING_MOCK_PORT`) and all three
  `STRIPE_PRICE_*` ids.** Without a configured price, the close link refuses. (BUILD-90)
- **Capture a GoldMoment's celebrate decision once, at fetch time.** The component stamps its flag on
  mount, so re-reading it kills the banner. (BUILD-35)

## Where the code is
- `auth.js` — `requireAuth` (session revocation, setup-only MFA sessions), `requireSuperAdmin`
- `closeLink.js` (`CLOSE_PLANS`, `formatChargeDate`) · `trialEnd.js` · `billingPlans.js` · `stripeKeys.js`
- `totp.js` · `shared/secretBox.js` — two-step sign-in
- `server.js` `app.post("/billing/webhook")`, `POST /admin/close-links`, `ensureStripeCustomer`,
  `checkBillingPriceModes`, `orgPlanTier`/`requirePlan`, `checkWriteAccess`
- `client/src/pages/Pricing.jsx`, `components/PlanPicker.jsx`, `shared.jsx` `goToPricing`, `api.js`
  `billingErrorMessage`
- `archive/scripts/create-billing-products.js` (superseded by `scripts/ops/stripe-live-prices.js`) — provisions prices (test first; `--live` required for live)
- `tests/close-link`, `trial-billing`, `one-date`, `billing`, `build92-close-existing`,
  `permissions-matrix`, `build98-security`, `first-login-matrix`

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## Super admin pattern
- **Open as support (FIX-57)** is the only way to see a customer's screen; nobody reads prod data to
  debug one. `POST /admin/orgs/:id/support/open` makes a `support_sessions` row and a two-hour token
  (`supportSid`). `requireAuth` reads that row live on every request: the session is in that one org,
  as an admin, READ-ONLY (every non-GET is refused, `support_read_only`) until
  `POST /support-session/allow-changes` with `confirm: true`. `requireSuperAdmin` refuses a support
  session, so no other org is reachable from inside one. The open is in the org's Activity
  ("Steward support viewed your account, 10:14 AM", org-local), and every change is actor
  `support` / "Steward support (First name)". An org admin turns it off in Settings, Security
  (`PUT /support-access`); off ends any open session at once and the console says "Support access is off".
  Rules in `supportAccess.js`; pinned in `tests/security.test.js` §11.
- `is_super_admin BOOLEAN DEFAULT false` column on `users` table
- Set via: `UPDATE users SET is_super_admin = true WHERE email = 'your@email.com'` in Supabase
- Login route includes `isSuperAdmin` in JWT payload and returned user object
- `requireSuperAdmin` middleware in auth.js — returns 403 (not 404)
- All `/admin/*` routes require both `requireAuth` + `requireSuperAdmin`
- After login: always `"/dashboard"` — super admins navigate to `/admin` manually
- `RequireSuperAdmin` component in main.jsx reads localStorage (not AuthCtx) so it works without re-render on redirect
- AdminDashboard.jsx has its own `adminFetch()` helper (not apiFetch) and its own layout — no AppShell
- Design tokens: `A` object (not `T`) — bg `#0a0f0a`, dark ops-tool aesthetic
- `POST /admin/orgs/:id/extend-trial` (2026-07-16 rewrite — previously crashed with "pool is not defined", dead pg-style code): extends `trial_ends_at` by `{days}` from `GREATEST(trial_ends_at, NOW())` (an expired trial extends from now, not from the past), and restores `subscription_status='trialing'` if it was `trial_expired` so the extension actually lifts read_only. `GET /admin/orgs` computes per-org metrics via grouped aggregates (one query per table), not per-org queries — `orgWithMetrics` remains only for `GET /admin/orgs/:id`.

## Auth (IMPORTANT)
- Login writes npe_token, npe_user, npe_org to localStorage directly
- LoginPage uses hardcoded fetch() to Railway URL, not apiFetch
- onboarding_complete comes back as 1 (number) not true (boolean)
- After login: `window.location.href = data.user.isSuperAdmin ? "/admin" : "/dashboard"`. `/today` still exists as a route in main.jsx but is now just `<Navigate to="/dashboard" replace />` (kept for bookmarks) — `TodayPage.jsx` was deleted 2026-07-16.
- RequireOnboarded guard in main.jsx checks both auth AND onboarding_complete; redirects to /welcome if onboarding_complete is 0
- `requireAuth` (auth.js) distinguishes `jwt.verify` failure modes and returns a distinct error code + message rather than one generic message: `{error:"token_expired"}` (TokenExpiredError), `{error:"invalid_token"}` (bad signature/malformed — e.g. what a server-side `JWT_SECRET` rotation looks like to every previously-issued token), `{error:"no_token"}` (missing/malformed Authorization header)
- Client (`api.js` `apiFetch`/`streamAI`) detects any of these three codes (plus the legacy `"Invalid token"`/`"No token provided"` message strings, for compatibility during a deploy) on a 401, clears `npe_token`/`npe_user`/`npe_org`, and redirects to `/login` with a "Your session expired — please log in again" message via `sessionStorage` — instead of leaving the app on a dead-end "Failed to connect" screen with a Retry button that could never succeed on a bad token
- A real production incident of this kind was traced to an out-of-band `JWT_SECRET` rotation on Railway invalidating all issued tokens — not a bug in the sign/verify code itself, which was already internally consistent. The fix above is about graceful recovery from that class of event (expected or accidental), not a correctness fix to token signing/verification.

## Onboarding flow (IMPORTANT)
- **ONBOARD-1: a new org lands on `/setup`, "Set up Steward for me"** (SignedUpPage, RequireOnboarded and
  PublicOnly all send a not-yet-onboarded org there); the step-by-step `/welcome` is one link away. Setup never
  emails anybody: staff invitations are `setup_invites` rows (`prepared`) until a person presses Send, which is
  the only path to `POST /auth/invite`. Journeys are built with `enabled:false`; receipts stay off. Super-admin
  prepares a plan (`POST /admin/orgs/:id/setup`) but may not press Start: the org's own admin does, so every
  write is in her session. `orgs.setup_started_at` / `setup_completed_at` are the minutes shown in super-admin.
- Signup → /welcome (RequireAuth, not RequireOnboarded) [before ONBOARD-1; /welcome is still the manual path]
- **Onboarding is on the Steward brand system (FIX 2026-07-21).** All 5 steps use the same cream / forest-green / gold palette + Steward's logo as the landing and the BUILD-12 in-app app — the old off-brand blue→green "AI" gradient (on the import CTA + progress bar) and the hexagon/diamond glyph are gone. `WelcomePage.jsx` imports the BUILD-12 `T` tokens from `components/shared` (no raw hex): primary CTA = solid `gold500` with ink text (matches the landing's "Start free", never a gradient); progress bar = flat green fill on a cream track; wordmark = DM Serif Display "Steward" (no glyph/SVG); errors ride terracotta (not red/pink); secondary actions are green (underlined links / green outline). The ONE allowed gradient is the documented gold-moment celebration sheen (gold→light-gold, `.gold-moment`). Emoji-free (BUILD-20 standing rule). Guarded by `tests/onboarding-brand.test.js` (grep-guard: no AI gradient / no blue / no diamond / wordmark present / tokenized, in `tests/run-all.sh`). DSF3 screenshots of every step: `docs/onboarding-brand-2026-07-21/`.
- WelcomePage is now a **5-step flow that finishes with real, working data** — not a blank slate. Rebuilt because the new home screen (goal banner, queue, funnel) shows nothing valuable until there's real donor data, a goal, and at least one impact metric configured. There is no guided-tour step — no GuidedTour/OnboardingWizard component exists in the codebase (see "What's NOT built" note below); a comment in WelcomePage.jsx marks where one would slot in if built later.
  1. **Org basics** — org name + mission/tagline → `PATCH /orgs/:id` (route extended to accept an optional `name` field for this; previously mission/focusArea/annualBudget/foundedYear/website only)
  2. **Import your donors** — centerpiece step. Embeds the real `DonorImport` component (now exported from Donors.jsx, was module-private) as a modal — same CSV import used everywhere else in the app, not a simplified onboarding-only version. Only skippable step: "I don't have a list ready yet — I'll do this later." Skipping sets `importSkipped` state, checked in step 5.
  3. **Set your first goal** — pre-fills from real imported data via `useMemo` over a `GET /donors` snapshot: if lapsed donors exist, suggests `{goalType:"lapsed_recovery", label:"Win back $X in lapsed giving"}`; otherwise suggests `{goalType:"total_raised", label:"Raise $X this quarter"}`. Calls `POST /goals`.
  4. **First impact metric** — pre-filled template built from the org name (string concatenation, not a template literal — `{amount}`/`{n}` must appear as literal placeholder text in the saved template for the backend's own `.replace()` logic to fill in later, not be evaluated as JS). "+ Add another metric" reveals an optional second one. Calls `POST /impact-metrics` once or twice.
  5. **Finish** — calls `POST /onboarding/complete` (seedOrgData + `onboarding_complete=1`) **at the end of the flow, not the start**, deliberately: goal/metric steps are non-skippable, so flipping the flag early would let a user who drops off mid-flow land on a half-set-up `/dashboard` on next login. Then an animated checklist, then a "ready" screen with "Go to my home screen →" always, plus a conditional "Load sample data & explore →" button shown only when `importSkipped && donorsSnapshot.length === 0`.
- FIX-226: that route and loading sample data call `ensureOrgLedger`, the one door to a chart. Only it calls `seedOrgData`.
- `seedOrgData` still seeds only structural data (26-account chart of accounts + one General Operating fund) — real donor/goal/metric data now comes from steps 2–4 above, not from seeding.
- Known-fixed bug: the mount-effect that redirects an already-onboarded org straight to `/dashboard` must have an empty dependency array (`[]`, mount-only) — watching `[auth]` re-fires reactively when step 5's `refreshOrg()` updates the auth context mid-flow, force-navigating away and skipping the "ready" screen (and its conditional sample-data button) before it renders. This exact bug existed latently in the old 3-step flow too, just invisibly, since both old final-step buttons already led to `/dashboard`.
- InvitePage: **on the PUBLIC auth convention (BUILD-36 B1) — cream page, Steward's logo + serif headline with gold underline, white card, GOLD "Accept invitation" button with INK text, forest links, tokens only** (it used to be a near-black navy card with the retired solid-green button — a different product than sign-in). Flow unchanged: invited staff land on /dashboard (org already onboarded). **Why the brand guard missed it, now fixed:** `brand-glyph.test.js` §6 only scanned for two specific off-brand hexes (emerald/AI-blue); the invite card was a whole DARK NAVY Tailwind theme no rule checked — the same "surface outside the swept bucket" class as the reset-email leak. §10–11 extend the guard to the **auth bucket** (Invite/Login/Signup/Forgot/Reset must carry NONE of the dark-navy/slate palette + invite follows the gold/forest/cream convention) and pin the server-rendered **unsubscribe/expired-link page** (already cream/serif) so neither can drift back to a dark theme. Guard proven (plant `#030712` → build fails → remove).

## Database tables (moved from the old "Database — key tables and columns")

### SaaS billing (platform)
- orgs table: `plan TEXT DEFAULT 'trial'`, `trial_ends_at TIMESTAMPTZ`, `stripe_customer_id TEXT`, `stripe_subscription_id TEXT`, `subscription_status TEXT DEFAULT 'trialing'`, `current_period_end TIMESTAMPTZ`, `grace_until TIMESTAMPTZ`
- Plans: `trial` | `seed` | `growth` | `impact`
- Subscription statuses: `trialing` | `active` | `past_due` | `canceled` | `trial_expired` (note: old rows may have `cancelled` with 2 l's — code handles both)
- **SECURE-3: `POST /auth/register` and `POST /auth/register-org` are closed to the public.** They answer 404 unless the server is in TEST_MODE (the battery) or a signed-in super-admin is calling (provisioning, `scripts/once/ckrh-provision.js` with SUPER_EMAIL/SUPER_PASSWORD/SUPER_CODE). People sign up through `/public/signup`, which never says whether an address has an account. What follows describes them as they behave when open.
- `POST /auth/register-org` — self-serve signup (creates Stripe customer inline; wrapped in try/catch that only logs on failure, so `stripe_customer_id` can still end up null — see `ensureStripeCustomer` below). The older `POST /auth/register` route (still mounted) never attempts Stripe customer creation at all.
- `GET /billing/status` — returns plan, subscriptionStatus, trialEndsAt, trialDaysLeft, graceUntil, currentPeriodEnd, accessState
- `ensureStripeCustomer(orgId, email)` helper — looks up `orgs.stripe_customer_id`; if null, creates a Stripe customer from the org name + given email, persists it, and returns it. `POST /billing/create-checkout` and `POST /billing/create-portal` both call this first instead of reading `stripe_customer_id` directly, so an org with no Stripe customer (legacy-route signup, or a failed inline creation) gets one transparently instead of the routes throwing "No Stripe customer linked to this org"
- `POST /billing/create-checkout` — creates Stripe Checkout session for subscription
- `POST /billing/create-portal` — creates Stripe Customer Portal session — for managing an *existing* subscription (payment method, invoices) only. NOT used by Reactivate/upgrade flows anymore (see PlanPicker below) since the Portal shows confusing empty states for an org with no subscription yet.
- `POST /billing/webhook` — handles checkout.session.completed (active + period_end + clear grace), invoice.payment_succeeded (active + period_end + clear grace), invoice.payment_failed (past_due + grace 7d), customer.subscription.deleted (canceled + grace 3d)
- `getOrgAccessState(org)` → `full | warning | read_only`. active/trialing → full; past_due/canceled within grace_until → warning; trial_expired or past/canceled past grace_until → read_only
- `checkWriteAccess` middleware: returns 402 `{error:"subscription_required"}` when read_only. Applied to all create/update routes across Donors, Grants, Volunteers, Tasks, Events, Campaigns, Board, and Custom Fields:
  `POST /donors`, `POST /donors/import-combined`, `PUT /donors/:id`, `POST /donors/:id/gifts`, `POST /gifts/import-history`,
  `POST /grants`, `PUT /grants/:id`,
  `POST /volunteers`, `PUT /volunteers/:id`,
  `POST /tasks`, `PUT /tasks/:id`,
  `POST /events`, `PUT /events/:id`, `POST /events/:id/attendees`, `PATCH /events/:id/attendees/:attendeeId`, `POST /events/:id/follow-up`,
  `POST /campaigns`, `PUT /campaigns/:id`, `PUT /campaigns/:id/briefing`, `POST /campaigns/:id/send`,
  `POST /board`,
  `POST /custom-fields`, `PUT /custom-fields/reorder`, `PUT /custom-fields/:id`,
  `POST /goals`, `POST /impact-metrics`, `PUT /impact-metrics/:id`, `POST /voice-memos/save`.
  DELETE routes are intentionally never gated (consistent across all of the above). Never blocks GET or export.
- `checkTrialExpiry()` job: sets trial_expired when trial_ends_at < NOW(). Runs on startup (+15s) + every 6h.
- Multi-state banner in App.jsx: read_only=red persistent; warning+past_due=amber update payment; warning+canceled=amber with grace date; trialing≤14d=green (amber at ≤3d). Warning/read_only not dismissible. "Reactivate" (read_only + canceled/warning banners) and "Choose a plan"/"Upgrade now" (trial banner) open `PlanPicker.jsx` → `POST /billing/create-checkout`, not the Portal. "Update payment" (past_due banner) still opens the Portal, since that org has an existing subscription/payment method to fix.
- Create/add buttons disabled with the `"Reactivate your subscription to make changes."` tooltip when `isReadOnly`, matching client-side the routes `checkWriteAccess` gates server-side: Add Donor/Log Gift/New Grant (Dashboard Quick Actions), Send Email (Dashboard Quick Action → Communications), "+ Add" (Donors), "+ Add Grant" (Grants List view AND Kanban view's own Add Grant button — these are two separate buttons), "+ New Campaign" (Communications), "+ New Event"/"Create Your First Event" (Events), "+ Add" (Tasks), "+ Add Volunteer" (Volunteers), "+ Add Board Member" (Board), "+ Add Field" (Settings custom fields)
- Settings.jsx billing badge: `BILLING_STATUS_META` lookup (label + bg/color/border per `subscriptionStatus`) covering `active | trialing | past_due | trial_expired | canceled | cancelled` — replaced an earlier ternary chain that had no `trial_expired` branch (fell through to "Trialing" for an org whose trial had actually ended)

## ONBOARD-1 · the start link for an org that already exists (2026-11-09)

- An existing org's paper goes through a start link (`server/onboard/startRoutes.js`), never a second close link: super-admin only, single use, 14 days, the token stored only as its hash.
- What she signs is `legal/start-agreement.md` rendered once; the SHA-256 is of exactly the text on her screen, and the sign step refuses any other hash. Bump `START_AGREEMENT_VERSION` with the file.
- `start_signatures` is append-only (a trigger refuses UPDATE). Its actor is `system:onboard/start-link`.
- Checkout runs on the org's EXISTING Stripe customer, subscription mode with `trial_end` = the first charge date; $0 is setup mode. A custom price is an inline amount on the band's own product: never a new product or price.
- `orgs.paper_done_at` is stamped only when a signature AND a card both exist (`startComplete.stampPaperDone`). Nothing else writes it. ONBOARD-2 reads it.
- A custom price is the amount every surface quotes: Settings → Billing and the day-minus-7 reminder read `custom_price_cents` before the band.

## SALES-3 · a quote signed from /ops → Sales (2026-11-12)

- A quote's private page (`/quote/<token>`, `server/admin/sales/quotes.js`) is the other door to an existing org's paper: super-admin made, 30 days or until accepted, the token kept only as its hash, the text hashed and the hash checked at signing.
- Accepting writes a `start_signatures` row for the linked org (`start_link_id` = the quote's id, actor `system:sales/quote-link`) and asks `startComplete.stampPaperDone`. Paper stays signature AND card.
- The subscription is created with `trial_end` = noon on the quote's start day in the org's zone, an inline price on the band's own product. The setup fee is an invoice item made after the subscription and tied to it (its first real invoice), never `add_invoice_items` (that charges today). No charge before the start day; `tests/sales3-close.test.js` §3 reads every request the billing mock saw.
- A quote's terms say they govern where they and the agreement's §2 differ (the first-charge day and when the setup fee is charged).

## ONBOARD-4 · the booking page (2026-11-24)

- `/book` is the website's one action: a short form (name, organization, work email, phone, what she uses today, roughly how many donors, an optional file up to 3 MB, what would make it worth it), then Jonathan's slots. `POST /public/book` (`server/admin/sales/booking.js`, `routesG.js`) keeps the answers and file in `sales_bookings` and runs SALES-2's inbound path: a deal sourced "Website booking", the note with her answers, and a task "Booked a call from the website… Read their answers before the call."
- The slots are behind one adapter, `client/src/marketing/booking/slots.jsx` (Calendly, a plain iframe allowed by vercel.json's frame-src; no provider script). The event's link is ONE value, `BOOKING_URL` in `client/src/marketing/booking/config.js`: Jonathan's "Steward intro call" (half an hour, Google Meet). No page names a calendar link (onboard4 §2). The booking tool sends her its confirmation; Steward sends a prospect nothing. SALES-4's calendar read moves the deal to Meeting booked when the event appears.
- A partner code is a row in `partners` (code, name, market; no commission field, by decision; payout terms stay in SALES-1's `sales_partners`). `/book?partner=<code>` says "Recommended by <name>" and tags `sales_deals.partner_code`; an unknown code is ignored. Jonathan adds codes in /ops → Sales → Settings → Partner codes.
- The file travels as a data: URL: the field caps (SECURE-2) pass a data: URL, and an anonymous body is read by the 5 MB parser (SECURE-1), so the limit is 3 MB.


## ORDER-1 · the order on the close link (2026-11-25)

- An order is a start link carrying `order_json` (what Jonathan typed, per deal; nothing public reads it). The page, the signature, the PDF, the signed-copy email and Checkout read one snapshot (`server/onboard/order.js`, figures from `shared/numbers/orderFigures.js`). Never compute an order figure anywhere else.
- A signature is an `order_signatures` row (append-only) with the snapshot, its SHA-256, the Terms version from `shared/terms.json`, name, title, email, time, IP and browser, plus ONBOARD-1's `start_signatures` row. Bump `shared/terms.json` with any change to the Terms page's words.
- A signed order is never edited; a change is a new order ("replace"), with a new number. An open order may be edited: the version goes up and a page opened before the edit can't be signed.
- Nothing is charged before the first charge: `trial_end` is the date she signed for; the setup fee is an invoice item tied to the subscription after the card goes in, never `add_invoice_items`. `tests/order1.test.js`.
- Order mail is billing mail (`order_signed_copy`, `order_request_sign`): the signed copy to the signer, and "Review and sign" only on Jonathan's Send.

## SALES-5 · one price per customer (2026-11-25)

- A customer's monthly price in /ops → Sales is `server/admin/sales/customerPrice.js` and nothing else: Stripe if billing, else the signed order or accepted quote (the newer), else the org's agreed `billing_mrr_cents`, else the deal's `value_cents`. ARR is `arrOf()` (× 12). The board, the deal header, the record page's MRR row, the forecast and the scoreboard read it; a new sales screen that shows a price reads it too.
- A deal's own `value_cents` is the pipeline value only. Saving it on a deal whose price is an order, a quote or live billing answers 409 `price_differs` until the person says "Change the pipeline value only" (`valueOnly`). It never changes the order or Stripe.
- The forecast counts a won deal Stripe doesn't bill yet from its first charge month ("Won, billing starts"), and a billing deal only in MRR now. `tests/sales1-crm.test.js` §15.

## SALES-6 · one link to send (2026-11-26)

- A deal gets a signature one way: **Send to sign** (`server/admin/sales/sendToSign.js`), which makes ORDER-1's order (read, sign, card on file, book setup) from the deal's newest quote: its plan, price, list price, start day (`order_json.startOn`, noon that day in the org's zone) and setup fee, plus the customer agreement. It needs the deal's organization linked to a Steward org and a contact with an email; otherwise it says which. The Quote panel's "Make a new link" is the same action. Steward sends nothing.
- A quote link made before SALES-6 that is unsigned offers "Open your order" (a POST from her page; the GET writes nothing). It makes the same order under the quote's own token, so the link she has keeps working. When the order is signed the quote reads `ordered`. An accepted quote stays accepted. SALES-3's quote routes stay for deals with no Steward org.
- The web page never shows `legal/customer-agreement.md`'s paper signature block (`server/onboard/agreementBlock.js` `bodyOf`); the signed PDF draws it filled in (organization, her typed name and title, the date and time ET, "For Steward Software LLC: Jonathan Atkinson, signed on issue"). The agreement file and its version are unchanged.
- The Price tile is `customerPrice.pick().tile`: an open quote whose price differs from the lead price is named beside it ("$299/mo deal value · $149/mo quote sent Nov 25, not signed") with **Use $149 as the deal value** (one POST, Undo is the value PATCH); a signed price says "signed Nov 26". ARR follows the lead price. The board card's subline is `pick().line`.
- With no sales mailbox connected, Last touch and Now say email can't count, with the link to Sales settings, where the mailbox is first. A mailbox keeps mail from 90 days before it was connected (`email.BACKFILL_DAYS`). A `/book` booking with a time is a meeting touch; a Calendly booking made on Calendly's own page never reaches Steward.

## ORDER-2 · an order can bill once a year (2026-11-30)

- A quote bills Monthly or Yearly (`sales_quotes.billing`). A yearly quote's `price_cents` and `list_cents` are the year's; its list is the annual list (ANNUAL_MONTHS × the monthly list). Send to sign makes a yearly order from it, with the quote's term. The SALES-3 quote link bills monthly only and refuses a yearly quote.
- A price's monthly figure, yearly figure and words are `shared/numbers/orderFigures.js` `perMonthCents` / `perYearCents` / `priceWords` ("$1,788 a year ($149/mo)"), and nowhere else. A yearly price's ARR is the year exactly, never the rounded month × 12.
- A yearly order's page says "$X a year, billed once on <day> · that's $Y a month", when it renews and the term; a monthly order's snapshot is as ORDER-1 made it.
- Billing in her app and the first-charge reminder read the org's newest signed order (`priceFor` source `order`, after free-until and a negotiated rate; an order signed by an org already paying is left out).
- An unsigned order that a new one replaces records `start_links.replaced_by`; her old link opens the newest order for the same org and signer, saying which it replaced. `tests/order1.test.js` §7.

## ORDER-3 · a signer always reaches the card step (2026-12-01)
- Billing readiness is every band's monthly, yearly and setup price, set, in Stripe, at pricing.js's amount, the band's product, and the right key for the place (live on prod, test on staging): `server/billing/readiness.js`, at boot and hourly. A miss is `/health` billing not ok with `missing` and one sentence, a line above Ship on /ops, and Send to sign refusing in that sentence. Stripe out of reach is unknown, never a refusal.
- The band's Stripe product is found by its own name (`STRIPE_PRODUCT_<BAND>`, else the `steward_<band>_*` lookup keys, else metadata: `server/billing/bandProduct.js`), never through a price variable.
- An order page load never counts toward a limit. The sign / card step is limited per order token (20 an hour), never per IP; its 429 says when, and that her signature is saved.
- After she signs, the card step never answers a raw 500: one sentence, Try again, her signature kept; Jonathan gets the /ops Stuck row and an email (him only). `server/onboard/cardStep.js`.
- Current Plan and Band come from one function (`shared/pricing.js planLine`). On a signed order the plan is the order's, with no Band line and no band move.
- The staging walk takes an order end to end every merge (step 9), in Stripe test mode on the walk org, and always cleans up (`server/onboard/walkOrder.js`, `staging_walk_orders`).

## ORDER-4 · a new customer signs before she has an account (2026-12-04)
- A deal whose organization never used Steward gets its org from **Make their Steward org** in the deal's Steward account section (`server/admin/sales/makeOrg.js`): the organization's name, linked, in onboarding (donor mail, staff mail and receipts off, no journey on, no subscription and no trial until she signs), no user, nothing sent. Super-admin only (the /ops door). One live made org per organization (`sales_made_orgs`' partial unique index claims it before the org row is written). Undo while nothing is signed and nobody has an account: the open orders stop first, then the link goes and the org is archived, never deleted.
- An order for an org with nobody in it lands her signed in: its Checkout's success URL carries FIX-32's one-time key (`/signed-up?…&o=1`); only the SHA-256 is kept, on the order and on the session's metadata. When her card goes in, the signer becomes the org's first admin (`server/onboard/orderSignin.js`, from `startComplete.js`), with a password nobody is told, and nothing is sent. `POST /public/order-signin` trades the key once (24 hours, spent atomically, Stripe must say the session is complete; two-step and super-admins refused). With an expired or spent key, `/public/order-signin/email` sends "Set your Steward password" to the signer only, and only once she has signed and her card is in.
- Emails are unique across Steward, so Send to sign refuses an org with nobody in it when the signer's email is an account in another org, and says so.
- The staging walk runs this path too (step 9b, `server/onboard/walkNewOrg.js`): a deal with no org, make it, Send to sign, sign with real clicks, test card 4242 on the session's customer, then the yearly cents, the start day, $0 today and her admin; cleanup archives the made org.

## POLISH-14 · viewers don't export unless an admin turns it on (2026-11-27)

- A new org starts with **Viewers can export** off (`orgs.viewer_exports_off` defaults to true, set in
  `server/db/ddl/builds/2026-11-27-polish14.js`, a catalog change: no org's row is written). Every org that existed
  keeps its setting; `scripts/ops/polish14-viewer-exports.js` counts them and, on Jonathan's decision, turns it off.
- Settings → Team shows **What each role can do** (`settings/RoleTable.jsx`): view, edit, trash, bulk edit, export,
  send, per role, from `shared/viewOnly.js` `ROLE_CAN`, which says what the server's gates allow. A viewer's Export
  cell reads the org's switch, live.

## CLOSE-1 · a HubSpot deal gets its close link from Steward (2026-12-09)

- A close is made one way. `server/billing/closeMint.js` (`mintCloseLink`) is the body of `POST /admin/close-links`; the /ops route and the HubSpot deal sync both call it. Never a second copy of the price check, the refusals or the Checkout parameters.
- A deal in the HubSpot stage "Send close link" asks for a link through four deal properties: `steward_plan` (a band from `shared/pricing.js`), `steward_billing` (monthly or yearly), `steward_contact_email` and `steward_org_name` (or `steward_org_id` for an org already in Steward). The price is the plan's list price. A deal's `amount` is never read, and no discount comes from HubSpot: a discounted close is an /ops close.
- One link per deal: `close_links.hubspot_deal_id` is unique and rides the same INSERT. A refusal or a missing property is a note on the deal, once per problem (`hubspot_deal_notes`). Writes are stamped `system:hubspot-close`. Steward sends the prospect nothing.
- The deal hears the outcome from Stripe: the billing webhook's `checkout.session.completed` moves it to its pipeline's won stage with `steward_org_id` and `steward_amount_paid` (what Checkout collected at signing). `checkout.session.expired` leaves it in place with a note. `close_links.hubspot_told_at` is the claim that makes a redelivery a no-op. A failed HubSpot write is retried by the next sync.
- `tests/close1-hubspot.test.js` holds it against a local HubSpot fake.

## BILL-1 · the next charge (2026-12-16)

- **What is charged next has one function, `server/billing/nextCharges.js`.** Billing's line, the seven-day reminder's amount, /admin's Next charges and `scripts/ops/bill1-next-charges.js` read it. Never work out a charge, its date or its card anywhere else.
- A disagreement between Steward and Stripe is shown with the difference in words, never resolved quietly. Stripe's figure is Stripe's own previewed invoice.
- Read a subscription's period and card through `server/billing/stripeDates.js`: Stripe keeps the period on the item now, and an absent date never overwrites a stored one.
- A close link is a Steward page, `/close/<token>` (`closePage.js`), alive 14 days. It opens Stripe's Checkout when she presses, at the row's own terms (`closeTerms.js`), and one link never has two live Checkouts. A link's state comes from `closeState` / `linkState` alone.
- A fresh link (`freshLink.js`) keeps the agreed price and first charge day and attaches to the organization that exists. It never reads today's price list. When the day can't be kept it refuses.
- The first charge is at noon on its day in the organization's own zone.
- Steward's receipt (`receipt.js`, kind `billing_receipt`) goes once per invoice and only while the switch on /admin is on. It ships off.
- HubSpot follows every close (`hubspotFollow.js`) on the stages it has: signed moves the deal to the won stage, expired leaves it with a note. Exactly one open deal must match, or none is moved and /admin says so.

## FIX-175 · an ended subscription is never treated as paying (2026-12-28)

- **Whether a subscription is running is Stripe's answer, asked at the moment it matters.** `subscriptionNow` (`server/orgs/billingOrg.js`) asks about the one on file, and `runningFor` also looks at every other one on her Stripe customer: use it before anything is sold. They only read. A subscription Stripe has ended, or has never heard of, isn't running. When Stripe can't be read, nothing is changed and the person is told to try again.
- Every way of signing an organization up again asks it: a close link, a fresh link, the close page, an onboarding order and a sales quote. A new one asks it too. An order asks when she signs as well, card or check, because another link may have been finished since it was made. Before a Checkout is opened, the others of hers are closed (`server/billing/oneCheckout.js`). Never decide from `subscription_status` or from an id being on file.
- **News about another subscription changes nothing on the organization** (`server/billing/subscriptionNews.js`). The event's subscription is compared with the one on file, and every event is read as Stripe has it now, because they come late and out of order. A finished Checkout goes through `attaching`: one that has ended starts nothing, and none takes the place of a different one that is active or trialing. One that is past due, unpaid or paused does give way: she is read-only and paying again, and it is logged so the old one gets canceled in Stripe. A payment that was made is recorded either way.
- **A billing event Steward couldn't save is let go and answered 500**, so Stripe tells it again. Everything the webhook does has to be safe to do twice.
- `/admin`'s Next charges leaves out a demo or fixture organization only when Stripe has nothing running for it.

## FIX-214 · one organization, one Steward plan (2026-12-29)

- **Anything that sells a subscription to an organization that exists takes its turn first** (`turn` in `server/orgs/oneTurn.js`, one per organization, held outside the database pool). Inside it: close every open Checkout page that sells, then ask `runningFor`, then open. In that order. Never close a `setup` page; it sells nothing. Never take a second turn inside one. Settings' door is `settingsSignup.js`.
- **A close link for a new organization takes `contactTurn` first, then its organization's turn, never the other way round** (`oneCheckout.js`, `closePage.js`). If the address it was sent to has an account by then, the link becomes that organization's.
- **A finished paper counts too, by the person's address and by date** (`boughtByOrder`, `boughtByLink` in `oneCheckout.js`): an order's signer may have no account there. A link or an order written after the other was finished is a new sale and isn't refused. "Make a fresh link" writes a new one, so it counts as meant.
- **Everything asked of Stripe inside a turn has a limit** (`limited` in `oneTurn.js`, put on the billing client once in `server/boot/steps-1.js`). Past it the question fails as unanswered and the turn ends. A client made any other way has no limit, so don't use one in a turn.
- "Never charged" is said only when `platform_payments` holds no payment (`everPaid`).
- **`runningFor` looks at the customer and at the organization's id in Stripe's metadata**, because a pair can sit on two customers. A new Steward subscription always carries `orgId` in its metadata.
- When exactly one good subscription runs and Steward isn't holding it, `putOnFile` puts it on file with its plan. When Stripe can't be read, nothing opens and nothing changes.
- **Somebody who owes a payment is never offered a plan.** `GET /billing/owed` gives the oldest open invoice and Stripe's page for it. The amount is what is left on it.
- **Only a person pressing Cancel ever stops a subscription, and then all of them stop** (`cancelPlans.js`). The webhook, a job and Next charges never cancel, refund or change one. A second one is shown there by name and `secondPlan.js` alerts Jonathan. "Has been told" is written only when the alert was handed over.
- Words on the red bar use tokens that don't flip in dark mode (`T.onFill`, `T.inkInverse`): its ground doesn't flip either.

## ONBOARD-6 · the January 1 card (2026-12-18)

- **/ops → Onboarding's January 1 card is read, never set.** Six checks per org (`server/onboard/januaryChecks.js`), each from the function the real run uses: BILL-1's `nextCharges` for the charge, YEAREND-2's fields and `statementPlan` for statements, MIGRATE-1's `changedRows` (else ONBOARD-3's `data_in_at`) for data, `thankBacklog` from FIX-63's start day for thank-yous, `orgMaySendEmail` and the mail types for mail, sessions and invites for people. A check is green only when the real run would succeed; nothing to do in January is "none", never red.
- **The platform card's expiry is read from Stripe** (the payment method on the subscription, else the customer's default, the order `stripeDates.cardOf` reads them in). Steward stores no expiry for its own billing card.
- **Core imports no other product.** The checks get Money's, Outreach's and Imports' functions from the boot wiring (`ctx.january`, `server/boot/steps-4.js`). A new read another product owns goes in that product's folder, as `server/imports/migrations/latestSigned.js` did.
- **One write: `january_checks`.** A run is kept by the 6 AM New York job (`januaryChecks`, once a day, claimed by a partial unique index) or by Recheck (POST, super-admin). GET /ops/january only reads the newest. Nothing is sent and nothing is charged. `tests/onboard6-january.test.js`.
- **The order signer's mobile is required** (ONBOARD-6 item 7): a 10-digit US number (eleven with a leading 1), refused blank or otherwise with `phone_required`, stored formatted. Only for reaching the signer about the account, never marketing, and the page says so. The billing contact's phone is not asked. The January 1 card's People check is amber when the org's newest order signature has none.

## Settings: one list, two rails (SETTINGS-1)

- **Every setting is in exactly one group** of `SETTINGS_GROUPS` (`client/src/components/settings/settingsTabs.js`). The rail, the
  search and the phone's list read it. A new setting goes in the list and in Settings.jsx; `tests/settings1-sections.test.js` is red on
  a duplicate, an orphan, or a panel drawn in two places.
- **An old section id is never removed from `SECTION_ALIAS`.** Those links are in people's inboxes. The address is
  `/app/settings?section=<id>&subtab=<tab>`; with no section, a computer opens Your preferences and a phone opens the list.
- A person's own choices go under Your preferences. The rules for everyone go under their group.
- Who signs reads one check, `signerFor(...).missing` (`server` through `GET /brand-kit`), in `client/src/lib/signer.js`: the dot, the notice and the menu.
- Up to 1200px wide the main menu is icons while Settings is open, and goes back to how the person had it after.

