# The rules of the house (ARCH-1)

Read this before writing code. Where it and a brief disagree, ask; don't guess.

[`map.md`](map.md) is the map of the code as it stood at MAP-1, and
[`recommendations.md`](recommendations.md) is the ranked list of what to cut, split or merge.
This file is the rules every build follows from here on. `scripts/ci/arch-check.js` enforces
the ones a machine can check (see "The ratchet" below), in CI and in the pre-push hook.

## Domains

Steward's code belongs to these domains:

| Domain | What it holds |
|---|---|
| donors | people, organisations and households, tags, merge, the person record |
| giving | gifts, pledges and installments, recurring gifts, soft and matching credits, the fiscal year |
| events | events, parties and guests, check-in, seating, auctions |
| mail | email, journeys, sequences, appeals, the send gates and the mail block |
| imports | file import, shape detection, the mapper, undo, exports |
| finance | deposits, fees, month close, budgets, bookkeeping sync (routes in `server/finance/`, one module per family; `routes/finance.js` only mounts them, SPLIT-4) |
| give | public giving pages, forms, the donor portal, Stripe Connect |
| webhooks | what other services tell Steward: Stripe, Resend, Mailchimp, PayPal, inbound mail, unsubscribe (`server/webhooks/`, one module per provider; `routes/webhooks.js` mounts them, SPLIT-7) |
| auth and orgs | sign-in, roles, invites, org settings, platform billing (routes in `server/billing/`, one module per family; `routes/billing.js` only mounts them, SPLIT-7) |
| ai | Atlas, Ask, Why, drafting, the AI switch |
| admin | the admin console, metrics, support access |

Each domain's server code will live in `server/<domain>/`: its routes, its service, its queries
and its tests. Today's files move there over the coming PRUNE builds, one domain at a time, moved
verbatim the FIX-1 way. **New server code goes in `server/<domain>/` now.** A new file that
belongs to no domain is a sign the domain list needs a line, so ask.

**SPLIT-1 moved `routes/crm.js` into `server/`**, in the folders its brief named (MAP-1's lines):
`server/events/`, `server/grants/`, `server/outreach/` (campaigns, journeys, thank-yous: mail),
`server/imports/`, `server/tasks/`, `server/reports/`, `server/majorGifts/`, `server/memberships/`,
`server/org/` (auth and orgs) and `server/donors/` (donors and giving). Each folder's `routes.js`
holds its main routes, with sibling files where one file would pass 1,500 lines, and `helpers.js`
for what two of its files share. What two domains share is in `server/shared/`, one file per job.
`routes/crm.js` keeps only the mounting: the order its routers sit in, and `mount()`.

## Products

The domains sit inside **six products on one shared core**: Core, Money, Outreach, Programs, Imports and Atlas (PRODUCTS-1).
`docs/architecture/products.json` says which product each module and table belongs to; `node scripts/ci/products.js` draws it as a page to read, `.generated/products.md`.
The boundaries are on code, never on data: there is one database and one picture of every person, and it is Core's.

- A product never imports another product's module, and its SQL never names another product's table, Core's included. It
  reads a person through Core's functions, and learns what another product noticed from the signals that product wrote to Core.
- Core never imports a product.
- A new module in a folder takes the folder's product. A new file straight under `shared/`, `routes/`, `client/src/lib/`,
  `client/src/components/` or `client/src/pages/`, and a new table, is added to `products.json` by the build that makes it.
- Every test has a product too, or is `core` or `all` (`node scripts/ci/products.js` works it out); a change inside Programs,
  Outreach or Atlas runs that product's lane (LANES-1, `docs/decisions/tests-and-ci.md`).
- What crosses today is in the `cross-product` baseline and only goes down.

## The three patterns

Steward is **one modular monolith**: one deployable, split inside by domain. Not microservices.
Three patterns, each where it fits:

- **Layered, with closed layers, for the core** (donors, giving, events, mail, finance): a route
  calls a service, a service calls queries. A layer talks only to the one below it.
- **Microkernel for integrations and import readers**: a small core plus plug-ins, one contract
  each. A giving source, a mailbox, a bookkeeping sync or a file shape (Bloomerang, DonorPerfect,
  a Givebutter export) is a plug-in that implements its domain's one contract. Adding one adds
  a file; it does not edit the core.
- **Events and a queue for background work**: anything slow, scheduled or retried (syncs,
  sweeps, big imports, digests) is a job on the queue (`jobQueue.js`), started by an event or a
  schedule, never inside a request. Adding people to a journey is one (`journeyBatch`, saved with the add; FIX-206): the
  request works a few seconds on a short list, and the job finishes it, or starts it if the request died.
  Sending a campaign is another (`campaignSend`, saved with the press; FIX-201): only the worker mails it, in turns.
  An event is a row in `events_outbox`, written with the change it follows, and each reaction to it is a handler (`server/<domain>/handlers/`, JOBS-1).

## One core, many faces

The app, the donor portal, the public giving pages, emails and mail-merge fields all get a donor's
numbers from the same functions ("One home per number" below). **No face computes its own.** A
portal total, a `{{lifetime_total}}` merge field and the profile's Lifetime are one call.

## No org-specific code

No `if (org === …)` and no code path for one customer. Differences between orgs are settings or
data. A demo or fixture org has an id in tests and seeds, never in app code. The `org-specific`
check fails any org id or slug in app code (tests, scripts and fixtures excepted). It is a hard
rule with no baseline (ORG-1). A test org that needs something of its own gets it the way any org
does: its Kind, the super admin's "Run background work" switch, or a setting in Settings.

## Permissions live where the data lives (ACCESS-4)

The server refuses data by role; the interface only decides what to draw. A screen hiding a tab,
a card or a column is a courtesy, never the guard.

- **One door.** Who may reach a route is decided in `requireAuth` (auth.js), after the route has
  matched, from the role and the per-person permissions read live on every request: the volunteer
  coordinator (VOL-1), the viewer (ACCESS-1), the portfolio (ACCESS-2) and the Team table's rules
  (`server/auth/roleRules.js`: billing is an admin's; the Major Gifts page and Giving strength need
  the Major gifts tick). A rule matches the route's pattern, never the typed URL, so a route added
  tomorrow is under it tomorrow. Somebody's own account is one list for all of them (`shared/ownAccount.cjs`, FIX-172).
- **What the table says is what the server does.** `shared/roleCan.js` is the Team table's words.
  A change to who sees what changes the rule and the words in the same commit.
- **A read that rides on every page** (the plan line, the band notice) is cut down for those who may
  not see the rest, never dropped from the page.
- **A figure on many answers** (Giving strength) is taken out of the answer by the door for someone
  without the permission, and a sort or filter by it is refused, not silently answered.
- **Atlas answers only from pages the asker can open**, and says so in one sentence when it can't.
- **The guard** is `tests/access4-roles.test.js`: every route of the live router, for each role and
  each per-person permission, serves or refuses as the suite's own reading of the Team table says.

## Layers

- **A route** reads the request, checks who is asking, calls a service and writes the response.
- **A service** holds the rule ("who is lapsed", "what a pledge still owes").
- **Queries** talk to Postgres.
- A route never contains SQL that computes a donor-facing number (a sum of `amount`, a gift
  date window, a count of people). It calls the service or figure source that owns that number.
- The client never computes a number the server already has. It shows it.

## Queries in bulk

- No query inside a loop over rows (N+1). Fetch the set once, with `= ANY(?)` or a join.
- Select only the columns needed; never `SELECT *` into a response.
- A big job (an import, a recompute, a sync) runs in batches as background work, not in a request.
- The yardstick is `messy-25k`: 25,000 people from a messy real-shaped file. A change that is slow
  there is slow.

## One home per number

Every figure a person sees has exactly one function that computes it. The giving numbers live in
`shared/numbers/` (NUMBERS-3): one module per concept, each with its SQL fragment and, where a screen
needs it, its function, and each tested by hand in `tests/numbers-home.test.js`. **Writing a new
copy of any of these is not allowed**; if the shared one doesn't fit, change it (with a test)
rather than writing a second.

| Number | Call this |
|---|---|
| Money in a total | `shared/numbers/money.js`: `MONEY(g)` (hard credit, refunds off), `GIFT(g)` (money above zero), `LIVE(d)`; the sum itself `MONEY_SUM(g, where)` / `MONEY_CENTS(g, where)` (NUMBERS-5) |
| The fiscal year | `shared/numbers/fiscalYear.js`: `fiscalYear`, `fiscalYearToDate` (cut at the org's today), `period` (fiscal or calendar), `thisAndLast`, `yearStarting`. It wraps `orgTime.orgPeriodBounds` |
| Lifetime giving | stored `donors.total_giving` (`donorSummary.js`), live `shared/numbers/lifetime.js` `LIFETIME(d)`; the profile opens `donor-lifetime` |
| Giving in a span (this year, any window) | `shared/numbers/givingBetween.js`: `IN_SPAN(g)`, `SPAN_SUM(g)` / `SPAN_CENTS(g)` (a report's year column), `givingBetween()`; never past the org's today. The last year a person gave (LYBUNT/SYBUNT's amount): `LAST_YEAR_JOIN` / `LAST_YEAR_SUM` (LEDGER-1) |
| Last gift | `shared/numbers/lastGift.js`: the latest dated gift above zero, never a refund or a credit row, the imported last gift as a floor; on one day the one recorded last, then the larger, then the one further down its file (`gifts.import_row`). Stored on the person by `donorSummary.js`, live `donor-last-gift` |
| First gift and first-time | `shared/numbers/firstGift.js`: `FIRST_DATE(d)` (the old system's first gift counts), `isFirstTimeIn`; on one day `FIRST_GIFT_ORDER` (recorded first, the larger, higher up its file) |
| Retained | `shared/numbers/retained.js`; `computeRetentionRate` (server.js) and the retention sources read it |
| Deposited | `shared/numbers/deposited.js`: `DEPOSITED`, `NOT_DEPOSITED`, `BANKED`, `DEPOSIT_NAME` (Finance, month close, the bookkeeper's file, the deposits file, QuickBooks) |
| Gifts thanked and waiting, and the thank-you time (FIX-94) | `shared/numbers/thankLine.js`: the last 30 days' gifts, each thanked or waiting on `thankBacklog.js`'s tests, the days each took, and the one wording of the line; the sources `gifts-to-thank`, `gift-to-thanked` and `unthanked` |
| A face's numbers (portal, account page, merge fields) | `shared/numbers/donorTotals.js` |
| Lapsed, lapsing, pledge-held, pledge overdue | `shared/numbers/lapse.js` (NUMBERS-4): one SQL fragment, `stateSql` and its conditions; `lapseRule.js` keeps the pure rule (the bounds, `lapseState`) the browser bundles |
| Major and the giving level | `shared/numbers/tags.js` (NUMBERS-4): the org's Giving levels cut on the last 12 months (`cutsOf`, `levelOf`, `LEVEL_SQL`); the tag, filters, groups and the Insights ladder read it. "Top tenth by lifetime" is `TOP_TENTH_SQL`, not major |
| Every other computed tag (lifecycle, retained) | `donorStatus.statusSql`, which reads `firstGift.js`, `lapse.js` and `tags.js` |
| Pledge balance and due | `numbers.pledgeSummary()` and the figure sources `pledges-open`, `pledges-due`, `pledges-overdue`, `pledge-payments`; a pledge's paid `shared/numbers/pledges.js` `PAID_OF`, what it has due `dueOf` / `DUE_SQL` (LEDGER-1), a grant's received `GRANT_RECEIVED` |
| An event's guests (invited, came, gave, ...) | `shared/numbers/events.js` `eventFigures()`: parties (a household once), people beside them; `numbers.eventStory()` for the page's story |
| Suggested ask | `shared/numbers/ask.js` (NUMBERS-4): one rule for the profile (`engagement.suggestedAsk`) and every Insights card, through `shared/smartAmounts.suggestedAskCents`, rounded by `naturalAskCents`; a rising donor steps up only when Room to give is known (`roomKnown`, NUMBERS-5) |
| People and households | `shared/numbers/households.js` (NUMBERS-4): `PERSON` (not deleted, not sample), `counts()` (people, households with a live person, giving units on EVENTS-3's `PARTY`) |
| What a list of who gave leaves out of the period's total (FIX-211) | `shared/numbers/notGivers.js` (one person or household on one line), put under the list by `server/reports/topDonors.js` `closing`; the source `not-givers`. "Gave more than", refunds taken off: `personWhen.js` `LEFT` |
| Who gave by name in a year, and what is left of it (FIX-200) | `shared/numbers/givenByName.js`: anonymous gifts never in it, a refund off its own gift whenever made, a giving fund's gift under the one home credited for all of it; how each home prints and what is asked is `server/reports/printNames.js`; the sources `print-names-gifts` and `print-names-left` |
| A household's money as one row (HOUSEHOLD-1) | `shared/numbers/householdGiving.js`: `householdMoney` (each person's Lifetime added, their gifts in a span, the latest last gift, the higher Wealth Score), `byYear`, `UNIT_LIFETIME` (a list sorted by giving unit), `addresseeOf`; the sources `household-giving` and `household-span`. Counts over a list's own filter: `households.countsWhere` |
| Net and fee | `shared/giftFooting.js` |
| A channel partner's payout (SALES-1) | `shared/numbers/partnerPayout.js`: `termOf`, `owedByMonth` (percent of ONBOARD-2's MRR or a flat amount, within the term's months and cap) |
| What the people someone brought in gave since (CONNECT-1) | `shared/numbers/broughtIn.js`: the people linked to a connector by Introduced by or Guest of, and their gifts dated on or after the link (money.js's rule); the figure sources `brought-in-people` and `brought-in-gifts` |
| Campaign and goal pace (FLOWS-7) | `shared/numbers/pace.js`: `paceOf` (On pace only when the share raised or committed is at least the share of time gone and the projection reaches the goal; Behind pace with the gap in dollars), `paceMath` (the projection). The server attaches it; no screen works it out |
| Who an audience reaches and why not (FLOWS-7) | `shared/numbers/audienceReasons.js`: Everyone's people only, each in one place by the send's own decision; the Overview, the campaign editor and the send read it |
| Records, the count a price is set by (PRICING-2) | `shared/numbers/records.js`: `RECORD` (a person with a gift in the last 24 months, the org's own days), `countRecords`, `countRecordsFor`, `SENTENCE`; the price itself is `shared/pricing.js` `priceFor` |
| Where every gift stands with QuickBooks (FIX-296) | `server/qbo/standing.js`: in, waiting, needs somebody or not going, each gift once; the panel, Finance, Home, the connection's card and Steward's answer read it |
| Tasks due or overdue (FLOWS-7) | `shared/numbers/taskDue.js`: `VIEW_SQL` (Tasks' views), `dueFor` (the morning email's list), `teamCounts` (its team row) |
| The Major Gifts pipeline (LEDGER-1) | `shared/numbers/pipeline.js`: `pipelineCounts` (everyone a fundraiser is assigned to, at one of five stages, placed else suggested; Lapsed beside it, never in it; scope said), `DEFINITION` (the one sentence Home's card and the board show), `asksFor`, `columnAsks`, `funnelCounts` (Home's Pipeline Funnel, placed vs suggested); the source `pipeline-stage` |
| Drift's heading (LEDGER-1) | `shared/numbers/driftFigures.js`: the counts and the at-risk figure worked out from the rows the list shows; people reached in the last 30 days are their own labelled line |
| A gift named in stored words (LEDGER-1) | `shared/numbers/giftText.js` `restateGift`: a thank-you draft's gift clause (amount, date, fund) restated from the gift rows at every read; This week's five read today's deck's words for a move still in it |

Every number on a screen is a `<Figure>` with a `source` (CLAUDE.md), so the place that computes it
is also the place its rows come from.

## The ledger layer (LEDGER-1)

Every money figure and every count a person sees is a derivation from the ledger (gifts, refunds,
pledges, soft credits as their own rows), computed in **one layer**: `shared/numbers/`, the figure
sources (`server/figures/`, split from `figureSources.js` by HOUSE-1, and `server/**/*Sources.js`) and `shared/giftFooting.js`. A screen, card,
PDF, email or Atlas answer reads that layer; it never sums, filters or counts gifts itself. When two
surfaces disagree after this, it is a display bug, findable in minutes.

- **A count is a number too.** Stage counts, drift counts, buckets and "N people" are computed in the
  layer, once, and every surface that shows one reads the same function (the pipeline: Home's Major
  gifts card and the board both read `pipeline.js`).
- **A heading is its rows.** A list's heading (its count, its total) is worked out from the rows it
  lists. People the list leaves out are a labelled line of their own, never folded into the heading.
- **Words that name money read the ledger when shown.** A stored draft, a weekly snapshot or a
  history line keeps its words, but the amount, fund and date in them are read from the gift row each
  time they are shown (`giftText.js`), never a copy made when they were written.
- **A paged list can be footed.** Every paged read ends its order on something unique (the figure
  sources end on the row's `id` and `amount`), so no page repeats a row; a foot that adds one page says
  "This page only", and the whole range's total is the head's figure.
- **Two ratchets hold it** (`money-math`, `gift-counts` below): a new SUM over a money column, a client
  `reduce` over amounts, or a COUNT over gifts, giving or stages outside the layer goes red in CI.
  The truth check (`tests/lib/ledger1Checks.js`) asks the surfaces the ratchet names at once.

## A view shows its own key (FRESH-6)

A view that reads by a key (a report, a list's view, sort and page, a person) shows the answer to
**its current key, or its loading state: never another key's answer**, not even for one frame.
`client/src/lib/liveRead.js` enforces it: `useLiveRead` stores every answer with the key that asked
(its deps) and returns `undefined` with `loading` while the key on screen has no answer of its own;
an answer for a key that has moved on is dropped. A view that reads outside `useLiveRead` stores its
answer through `useAnswerFor(key)` from the same file. A re-read of the **same** key after a write may
keep the old answer until the new one lands (the same question, a moment older); a new key never
does. A create hands its row to the lists that show it at the answer (`lib/justMade.js`, through
api.js), as a delete already takes its row off.

## Words

Defined once. Use these words in code, copy and briefs.

- **A gift**: money the organization received, one row in `gifts` with an amount above zero. A
  refund is a negative row against it, never an edit to it.
- **A pledge**: a promise to give an amount, one row in `pledges`. It is not money until a gift
  pays it.
- **An installment**: one scheduled part of a pledge (`pledge_installments`), with a due date.
- **A soft credit**: recognition, never money. A person is credited with a gift someone else
  made. It is never in lifetime, a campaign total, a goal or an average (`creditTypes.js`).
- **A matching gift**: money, from a company, credited to the company. The employee whose gift it
  matched gets a soft credit for it.
- **A household**: people who give together, one row in `households` with its members in
  `donors`. A household is counted once where the screen says households, and its people are
  counted where it says people.
- **A party** is one row of an event's guest list: one registration, which may seat several
  people. **People** are the distinct persons at the event. Say which one a count is.
- **The fiscal year**: the org's setting (`fiscal_year_start_month`), labelled with its dates
  (`shared/fiscalPeriod.js`: "FY 2026–27", or "FY 2026" when it is the calendar year). A screen
  that means the calendar year says "2026" and computes the calendar year on purpose.

## Types that cannot collapse into each other (TYPES-1)

- **A row of a file is typed once, before any writer sees it.** `shared/importRowKind.js` reads a Type, Status or
  Method cell into exactly one kind (`kindOfWords`: gift, pledge, pledge payment, soft credit, refund, in-kind), for
  every door (the one reader, the old mapper and workbook, Gift history), and `typedRows` turns the reader's plan into
  one record per row (gift, pledge, pledge payment, soft credit, refund, person only, set aside with its reason). The
  commit refuses a plan in which a row is two types or none. A new door calls these; it does not read the words itself.
- **The database refuses what can't be true** (`server/db/ddl/builds/2026-11-29-types1.js`): a pledge is never a `gifts`
  row, anywhere. Inside the door that types every row (the one reader's commit sets `steward.typed_import` for its
  transaction) the database also refuses a gift date that is not a calendar day, a soft credit as a `gifts` row, a refund
  that points at no gift received in its org, a pledge payment with no pledge, and a soft credit on no gift received; the
  kind is checked at once, the links when the transaction commits. The other doors still write what they always did (the
  old mapper's unlinked refunds and credit rows, a hand-entered matching credit, legacy text dates); a door joins the
  rules by typing its rows with `importRowKind.js` and setting the flag. Old rows are never re-checked;
  `scripts/ops/types1-census-readonly.js` counts them.
- **Every import balances, and one function says so.** `shared/importReceipt.js` `receiptOf` counts the rows of the
  file (never the header) by their one type; the preview's headline, the stored receipt, the footing, its PDF and the
  check page render it. `tests/import-invariant.test.js` generates a thousand seeded files and holds rows, dollars
  (receipt, PDF, database, Lifetime), types and Undo to their keys.

## Size

No new file over 1,500 lines. A file already over that may only shrink, and the ratchet allows it
to grow by at most 50 lines in a build (so a fix can land while the split is still to come).

## The connection budget

- The pooler (Supabase → Database → Settings → Connection pooling → Pool Size) holds 40 clients across every process; `POOLER_SIZE` tells `npm run status` if it changes.
- Each process opens at most `DB_POOL_MAX` plus the set-wise pool's `min(3, max(1, floor(DB_POOL_MAX / 3)))`: web 10 + 3 = 13 (the default), worker 5 + 1 = 6.
- A deploy runs the old web, the new web and the worker at once.
- The rule: **2 × web + worker ≤ pooler size** (today 2 × 13 + 6 = 32 of 40). `npm run status`'s `db pool` line checks it.
- With more than one web replica the rule is **replicas × web × 2 + worker ≤ the smaller of the pooler size and Postgres's `max_connections`** (SCALE-4, `server/perf/connectionBudget.js`), and `web` and `worker` there count everything a process may open (FIX-305): a web 10 + 3, its cancel and its gift locks, 15, and one more to hear the others' sign-outs when there is more than one; the worker 5 + 1, its cancel, its gift locks and its wake listener, 9. One web is 1 × 15 × 2 + 9 = 39 of 40. Two are 2 × 16 × 2 + 9 = 73, so the Capacity card does not advise one until the first two steps of `docs/needs-jonathan/FIX-305.md` are done. A new connection of any kind is added to that file's sum.
- Background work holds one connection where it can: a whole-org pass runs on `withPinnedClient` (`server/db/query.js`), as the nightly number check does (SCALE-4).
- **A background job holds one connection and asks for at most one more, and the worker runs one job fewer than it has connections** (FIX-149), whatever `WORKER_CONCURRENCY` says. So one connection is always free or in use by work that needs no other, and something always finishes. Two held while a third is asked for froze all background work until a restart. How: `docs/decisions/architecture.md`; the number it really runs is `/health` → `worker.pool.jobs`.
- LOAD-1: a process may also open one connection to cancel an abandoned read (`requestLimits.cancelPool`), only while it cancels, closed after 10 s idle. Keep one spare per process under the pooler for it.
- **Online gifts keep at most four of the web's ten, and what follows them three** (FIX-157, `server/shared/places.js`). Both keep one connection while they ask for another, and background work may start only while fewer than eight are in use, so together they stay under that and something can always finish. The two numbers are worked out from `DB_POOL_MAX` and `WEB_RESERVED_CONNECTIONS`. The rest wait in memory, holding nothing.
- **In the web process, new background work stops at eight, work that already holds a connection at nine, and the tenth is a page's. Work that needs two or more takes a turn first** (FIX-166, `server/shared/requestLimits.js`; journey checks: `server/outreach/journeyTurn.js`). So one connection is always moving between the holders. A holder that has waited a minute gives up and is said in the log (`[conn-hold]`); `/health` → `pool.limits.gaveUp` should always read zero.
- **A missing chart of accounts is built on one connection** (FIX-226, `ensureOrgLedger` in `server/boot/helpers-1.js`). Callers in one process stand in `inLine`, which keeps none; the one whose turn it is takes the lock and does the work on that same connection (`withPinnedLock`). Inside a transaction the lock is the transaction's own. Nothing called under a lock or a transaction sends statements to `pool` itself: `query()` and `run()` stay on the connection already kept.
- FIX-139: a process keeps its gift locks on one connection of their own (`server/shared/lockKeeper.js`), opened when a gift is being saved (or a monthly gift changed, FIX-199) and closed after 10 s idle, so a gift waiting its turn never takes one from the pool. Keep one more spare per process: with both spares in use everywhere, 32 + 6 = 38 of 40.
- **Every pool made in `server/` goes through `survive(pool, name)`** (FIX-197, `server/shared/connectionLost.js`), so a dropped connection fails only the work using it; `lockKeeper.js` listens for itself.
- Work whose lock is on another connection carries on without it, so where nothing in the database stops a second one, it asks `lockKept()` just before the step that can't be taken back. Why: `docs/decisions/architecture.md`.

## Request limits (LOAD-1)

- Every web request's statements stop at 10 s (`REQUEST_STATEMENT_TIMEOUT_MS`), and so does its wait for a connection; the answer is a 503 with "This took too long; try again or narrow it." A route whose single statements are big by nature takes a named longer limit from `LONGER` in `server/shared/requestLimits.js`, never an ad hoc `SET`.
- A read the browser abandons is cancelled. A write is never cancelled half way.
- No connection is held across an await on anything but the database (an AI call, Stripe, S3, mail, an HTTP call to the app itself). The places that still do are listed in `docs/history/LOAD-1.md`.
- **No request holds more than five connections at once** (PROFILE-SPEED-1, `pools.js` `PER_REQUEST_MAX`): its statements take places in `requestLimits.checkout`, so a route that fans out with `Promise.all` waits for its own places instead of taking the pool. Raising it is not the fix for a slow route; fewer statements are. A request goes past five only when every connection it holds is a callback waiting on another, and then says so in the log (`[conn-cap] <route>`).
- REPORTS-SPEED-2: a report's statements share the report lane, a third of `DB_POOL_MAX` per process (`server/shared/reportLane.js`), so reports together never hold more; a report past its limit says "This report took too long to run. Try a smaller date range, or try again in a minute."

## Tests

- Each domain's tests live with it (`server/<domain>/`), as files move there.
- Any change to a number needs a test against an independent key: a value worked out by hand or
  by the truth check (TRUTH-1), never against the app's own SQL.
- The battery finds suites by itself (`tests/run-all.sh` runs every `tests/*.test.js`). A suite
  that cannot run in the battery says so on one line in its own file:
  `// battery: skip — <reason>`. `tests/every-test-runs.test.js` checks both.
- A guard must be proven able to fail before it is trusted (CLAUDE.md).
- **Tests set their own clock.** A test that depends on today's date fixes its own date
  ("Tuesday 4 Nov 2026, 2 PM ET") through `tests/clock.js`, never `Date.now()` or `new Date()`.
  Anything that reads a date gets boundary tests: midnight UTC (still yesterday in New York),
  the last day of a month at 11 PM ET, the last day of the fiscal year, and the DST change.
  The `real-clock` check is a hard rule since CLOCK-1: no file under `tests/` reads the real
  clock (`tests/clock.js` gives `testNow`, `civilDay`, `dayOffset`, `civilYear`). The weekend pin
  is gone with it: the battery gives the same result on any day and at any hour, proven by
  running it at 11:45 PM ET on a Saturday and at 10 AM on a Tuesday. `tests/clock-boundaries.test.js`
  holds the key figures at the boundaries.

## Where the rest goes

- **The repo root.** New code goes in `server/<domain>/`, `shared/` or `client/`, **never the root**
  (HOUSE-1). The root keeps only what must sit there: `server.js` (the entry), `worker.js` (the
  worker's entry) and `db.js` (the SPLIT-2 shell), each named with its reason in
  `docs/architecture/baseline/root-js.json`. `scripts/ci/root-ratchet.js` fails CI on any other new
  root `.js`, and the baseline of files still waiting to move may only shrink. A module moved from the
  root keeps its name in its domain's folder (`git mv`), its exports unchanged and no shim left behind;
  `scripts/lib/movedModules.json` lists each move, so `readSource()` reads its text as it was.
- **The route map.** `node scripts/ci/route-map.js` writes `.generated/route-map.md`, which names, for every API route and every screen,
  the modules that compute its answer, and lists the screens that reach one figure through two
  modules under **Two sources**. It is worked out from the tree when it is read and never committed
  (PIPE-2). **Two sources is a ratchet** (TRUST-3, Jonathan 30 Nov): `docs/architecture/baseline/two-sources.json` lists the rows allowed
  (none since TRUST-3), a new row fails CI, and a row that goes away comes off the baseline. A figure's
  source descriptor (`{ key, params }`) is built once, in `shared/numbers/attach.js`.
- **Scripts.** Nothing new goes in the `scripts/` root.
  - `scripts/ops/`: what Jonathan runs by hand (drills, read-only SQL, prod checks, Stripe setup).
  - `scripts/ci/`: what CI, the battery, the hooks or a test runs.
  - `scripts/once/`: a one-time script. It is deleted after it has run on prod and Jonathan
    says so. A script that only served one build's walk or capture is deleted with that build.
  - The existing folders (`scripts/lib/`, `scripts/seed/`, `scripts/load/`, `scripts/sql/`,
    `scripts/nightly-ai/`, `scripts/demo-sites/`, `scripts/demo-assets/`, `scripts/fixtures/`)
    stay where they are. `scripts/README.md` lists what Jonathan runs, with each command.
  - A deleted script is listed in `docs/architecture/scripts-removed.md`; `git show` brings it back.
- **A new route goes in its domain's file** under `server/<domain>/`. `routes/crm.js` registers
  none and only shrinks (the `crm-routes` check). A giving route goes in its family's file under
  `server/give/` (SPLIT-3); `routes/give.js` only mounts them and only shrinks (`split-shells`); each moved file may grow
  to the 1,500-line rule (`big-files`). A webhook goes in its provider's file under `server/webhooks/`, and a Stripe event in its
  family's file under `server/webhooks/stripe/` (SPLIT-7): the door, `index.js`, asks each family in turn, and a family that
  answers the webhook itself returns that answer. Import reading goes in its part of `shared/importShape/`, and one system's columns in
  `shared/importShape/systems/`; the one reader's is in `shared/sheetRead/` (SPLIT-5); `shared/importShape.js` and
  `shared/sheetRead.js` are only the indexes. A file that is moved verbatim keeps its ratchet
  counts: `node scripts/ci/arch-check.js --update --moved <old file>` hands them to the new files,
  and refuses unless they add up. A move-only build runs on a `split-*` branch, where
  `scripts/ci/route-diff.js` must find no change in any route's method, path, middleware or order.
- **Routes.** A route is deleted only when a person-readable search shows no caller in the
  client, the server, emails, templates, schedulers, scripts and outside services (Stripe,
  Resend, Mailchimp, PayPal, QuickBooks, Google, Microsoft), **and** its path carries none of
  `token`, `webhook`, `public`, `pay`, `unsubscribe`, `callback` or `run`. A route that fails
  either test needs Jonathan's yes. Every route reviewed is a line in
  `docs/architecture/routes-reviewed.md`: who calls it, or what was searched.
- **Generated files** (suite timings, the route inventory, the route map, the product page, every
  test's product, anything a run writes) are never committed: `products.md` changed in 34 of 52 merges, and
  nearly every pair of open PRs conflicted in it (PIPE-2). They are written to `.generated/` (git-ignored) and rebuilt on demand. The one
  committed baseline is `audit/suite-counts.json`, the pass-count ratchet, because a ratchet needs
  a floor that a run cannot lower.
- **Screenshots and captured output** are not committed. A walk keeps its notes in markdown and
  its pictures outside git. CI fails on any committed image over 500 KB outside
  `client/src/assets/` and `assets/`.
- **Decisions.** `docs/decisions/house.md` holds the house-wide decisions (soft credits, the
  weekly email, one fiscal year, the modular monolith, no org-specific code, tests set their own
  clock); each area's file holds the rest.
- **History.** One file per brief in `docs/history/` (`docs/history/<BRIEF>.md`). Add a file;
  never edit another brief's. `docs/history/README.md` says how. The same for things waiting on
  Jonathan: `docs/needs-jonathan/<BRIEF>.md`, with `node scripts/ci/needs-jonathan.js` printing
  the open list.

## Classes of bug we design out (29 Nov)

We stop fixing bugs one ticket at a time and remove whole classes of them. Each class has one rule,
one guard a machine runs (a ratchet in `scripts/ci/arch-check.js` or a CI suite that fails when the
rule is broken), and one build that owns it. **Every brief names the class it serves and the guard
that proves it** (`docs/briefs/TEMPLATE.md`), and its findings table has a class column. A finding
that fits no class is said so, and is a candidate for an eighth.

| # | Class | The rule | The guard | Owner |
|---|---|---|---|---|
| 1 | Divergence (one ledger layer) | A figure is computed once, in the ledger layer (`shared/numbers/`, the figure sources), and every screen, draft and report reads it; no screen does its own money math or count | `route-gift-sql`, `number-copies` and LEDGER-1's ledger ratchets in arch-check; `assertSurfacesAgree` (`tests/lib/surfacesAgree.js`) over every surface they name | LEDGER-1 |
| 2 | Permissions at the data | The server refuses the data by role; the interface only decides what to draw. A screen never hides what the server would hand over | ACCESS-4's permissions suite and `tests/tenant-matrix.test.js` | ACCESS-4 |
| 3 | Types that can't collapse | A soft credit is never a gift, a date never a note, a header never a row: each kind is its own type, held by a constraint, not by care | TYPES-1's constraints and suite, `tests/real-shaped.test.js` | TYPES-1 |
| 4 | Import invariants | Every import foots (rows in = rows written + rows set aside, to the cent), checked by the machine on every run | TYPES-1's invariants in `tests/real-shaped.test.js` and the truth check | TYPES-1 |
| 5 | Freshness tied to the query | A view may show a skeleton, never another query's data; a read after a write is never older than it. Enforced in `liveRead` itself | `tests/stale2.test.js`'s browser leg | FRESH-6 |
| 6 | No unwired control | Every control does something when clicked: a request, a dialog, a navigation or a visible change. A `<button>` has an onClick, is a form's submit, or is disabled with a title saying why; an `<a>` has an href. A move a person may not make says so where she clicked, never lands nowhere in silence | `unwired-controls` (a hard rule) and `disabled-no-reason` (a ratchet) in arch-check; smoke-walk's last leg clicks every control on every screen (`tests/lib/deadControlWalk.js`, `tests/lib/deadControls.js`) | GUARD-1 |
| 7 | Builder and checker apart | The build that makes a change is not the only judge of it: every fleet FAIL a build fixes becomes `tests/fleet/<fleet ID>.test.js`, reproducing the fleet's own steps, so a fixed bug can only return by failing CI; the fleet re-walks what the build says changed (`docs/fleet/<BRIEF>.md`) | `tests/fleet.test.js` runs the folder and holds it to its shape (named for the ID, quotes the fleet, names the fix) | GUARD-1 |

## The ratchet

`node scripts/ci/arch-check.js` runs in CI's `guards` job and in the pre-push hook. Each check
keeps today's violations in `docs/architecture/baseline/<check>.json`. A check fails when a count
goes **up**. When a build removes violations, it lowers the baseline in the same commit
(`node scripts/ci/arch-check.js --update`, which refuses to raise a count). The checks and how
each one matches:

| Check | Baseline | Method |
|---|---|---|
| `big-files` | every tracked `.js`/`.jsx` file over 1,500 lines, with its length | `git ls-files`, count `\n`. A file not in the list may not exceed 1,500; a listed file may not exceed its baseline + 50 |
| `route-gift-sql` | per file of server code outside `shared/numbers/` (NUMBERS-4 widened it from `routes/`), the lines that sum `amount` or window gift dates | a line matches `SUM(` … `amount`, or `g.date`/`gifts.date` compared with `>=`/`<=`/`BETWEEN`, or `LEFT(…date…, 4)`; counted per file. `money-sums.md` classes every money sum |
| `counts-rule` | per file of server and shared code, the SQL statements that sum a gift amount `FROM gifts` and read none of the counts rule (FIX-66) | a template literal that joins `gifts`, has `SUM(…amount`, and names none of `MONEY(`, `GIFT(`, `COUNTS_ROW(`, `countsInTotals`, `ALL(`, `ON_FILE(`, `IN_SPAN(`, `LEDGER_LIVE(` (or the named lines `UNCONFIRMED(`, `ERASED(`); `scripts/ci/countsRule.js`. A gift counts only when confirmed, received and not undone, its person neither trashed nor erased (`shared/numbers/countsInTotals.js`) |
| `number-copies` | per app file outside `shared/numbers/`, the lines with a donor label's own rule | a 90th percentile of lifetime, a comparison with `giving_level_major_cents`, a lapse window built from 365 days off a last gift, or a first gift from `MIN(LEFT(date,10)) FROM gifts` (NUMBERS-4) |
| `fiscal-year` | per file, the lines that compute a fiscal-year boundary | a line reads `fiscal_year_start_month` / `orgFiscalStartMonth(` / `fiscalStartMonth` **and** builds a date from it, or is a known hand-rolled form (`fyOf`, `finPeriodBounds`, `windowsFor`); `orgTime.js` and `shared/fiscalPeriod.js` are exempt |
| `scripts-root` | the files in the `scripts/` root | `git ls-files scripts/` with no further `/` (a README excepted); the list may only shrink |
| `raw-amount-input` | a hard rule since FIX-70: every money box in the client is `AmountInput` or `CentsInput` (client/src/components/inputs/AmountInput.jsx) | `scripts/ci/rawAmountInput.js`: an `<input>` whose value is a money field, or a numeric one labelled with money. The marketing calculators, which save nothing, are out of it |
| `real-clock` | a hard rule since CLOCK-1: no test reads the real clock | the lines of every `.js` under `tests/` (not `clock.js`, `lib/browserClock.js` or fixtures) with `Date.now()` or a bare `new Date()`, comments stripped |
| `org-specific` | none (a hard rule, ORG-1) | outside comments, in app code (not tests, scripts, docs or audit): a quoted `org_…` that is not one of Steward's own words (the list in `scripts/ci/org-names.js`), a made-up org's id or slug (`scripts/lib/fixtureOrgs.js`), or an org's slug compared with a literal. `node scripts/ci/org-names.js` lists them |
| `crm-routes` | none (a hard rule, SPLIT-1) | a line of `routes/crm.js` that registers a route (`app.get(` … `routers.x.post(`) |
| `short-ids` | none (a hard rule, IDS-1) | a line of server code with `uuid().slice(` or `randomUUID().slice(`, or a UUID with its dashes stripped cut to 12 hex or fewer. A new row id is `newId(prefix)` from `server/shared/newId.js` |
| `split-shells` | `server.js`, `db.js` and `client/src/components/DonorProfile.jsx`, each with the length SPLIT-2 left it | count `\n`; a shell may not grow past its baseline. New code goes in its parts: `server/boot/` (helpers, steps), `server/db/` (pool, query helpers, schema, `ddl/partN.js`, seed) and `components/profile/` (the `useProfile*` hooks, the tabs, the rail) |
| `boot-shares` | none (a hard rule, SPLIT-2) | in `server/boot/helpers-N.js` and `steps-N.js`, a write to a module-scope name (outside the `__boot.register` bind) whose next statement is not `__share({ name })`; without it every other module keeps reading the old value |
| `plan-prices` | none (a hard rule, PRICING-2) | a line of app code or `scripts/ops/` (not `shared/pricing.js`, not comments, not the marketing site, which shows none) with a price key given a number (`monthlyUsd: 249`), or a band's figure or a "$NNN a month" beside a plan word |
| `one-pdf-maker` | none (a hard rule, FIX-312) | a line of app code outside `server/shared/pdfDoc.js` that requires or imports `pdfkit`. pdfkit alone prints a letter outside Western European ones as other letters |
| `money-math` | per app file outside the ledger layer, the lines that do money math (LEDGER-1) | a line with SQL `SUM(` over a money column (`amount`, `total_giving`, `target_amount`, `gift_amount`, `*_cents`, `raised`, `imported_total`, `price`), or a client `.reduce(` over `.amount`, `.cents`, `.*Cents`, `.totalGiving`, `.askAmount`, `.raised`, `.value`. The layer (`shared/numbers/`, `server/figures/`, `server/**/*Sources.js`, `shared/giftFooting.js`) is exempt |
| `gift-counts` | per app file outside the ledger layer, the lines that count gifts, givers or stages (LEDGER-1) | a line with SQL `COUNT(` and `FROM gifts`, `JOIN gifts`, `gift_count`, `total_giving`, `last_gift_date`, `suggested_stage`, `x.stage` or `FROM opportunities` |
| `unwired-controls` | none (a hard rule, GUARD-1) | per client `.jsx` file, each opening tag read whole: a `<button>` with no `onClick` (or key, drag or pointer handler), no `type="submit"`, and not `disabled` with a `title` or `aria-describedby`; an `<a>` with no `href`. A tag that spreads props is not counted. `node scripts/ci/unwired-controls.js` lists them |
| `disabled-no-reason` | per client file, the disabled buttons that don't say why | a `<button>` with `disabled` and no `title` or `aria-describedby`; one disabled only while its own work runs (`disabled={saving}`) is exempt, its label is the reason |
| `money-predicates` | none (a hard rule, HOUSE-2) | outside `shared/numbers/money.js`, a line of app code or `scripts/` that defines `MONEY`, `GIFT` or `LIVE` as a function or as SQL, or a line of app code with `refunded_in_full IS NOT TRUE` or the credit types spelled out (`server/money/creditTypes.js` excepted) |
| `bare-gift-rules` | per file, the lines that count a gift row by `amount > 0` alone (HOUSE-2) | a gift alias's `.amount > 0`, or `amount > 0` on a line that reads `gifts`; `GIFT` and `KEPT` also leave out a gift refunded in full |
| `silent-downloads` | none (a hard rule, HOUSE-2) | per client file outside `lib/saveFile.js` and `lib/downloadFile.js`: `.download =`, a download link, `createObjectURL(` or `.blob()` (bytes shown on the page are listed with a reason in `scripts/ci/silent-downloads.js`), a `say` that drops the result, a blocked pop-up that just returns |
| `figure-census` | none (a hard rule, HOUSE-2) | a module in `shared/numbers/` or `server/numbers/` with no line in `shared/numberCensus.js` `FIGURE_MODULES`, or a line whose module is gone |
| `cross-product` | per file and target, the crossings between products (PRODUCTS-1), keyed `<file> > <table>` or `<file> > <product> modules` | `scripts/ci/products.js`, from `products.json`: a relative `require` or `import` of a file in another product (Core may be imported; the files in `wiring` only mount), or `FROM`, `JOIN`, `INTO`, `UPDATE`, `USING` or `TABLE` before another product's table in server code. `server/db/` is the schema's home and is not counted. It can't see a table name built at run time, a function handed over in `ctx` or `deps`, or a screen calling another product's route. `node scripts/ci/products.js --list <file>` lists them |
| `gift-gate` | none (a hard rule, FIX-139) | `scripts/ci/giftGateRule.js`: in server code, a call to `findSameGifts(`, `askBeforeGift(`, `askAgain(` or `sameGift.ask(` with no `gate(` or `enter(` before it in the same function. An ask that writes nothing itself is listed there by file, with how many and why |
| `donor-send-names` | per file, the donor emails that don't say whose they are (FIX-185) | `scripts/ci/donorSendNames.js`: a message that spreads `donorSendOpts(` (or a const holding it) with no `_stewardDonorId` of its own, or one written as nothing. It can't tell the right person's id from the wrong one's, and a send that never calls `donorSendOpts` is not seen |
| `schema-record` | none (a hard rule, FIX-100) | `scripts/ci/schema-changes.js`: the closed old script (`server/db/ddl/`) changed without a new pin and its reason, a file in `server/db/changes/` that main has was edited, renamed or deleted, a name or form its README doesn't allow, or a drop, rename, type change or `SET NOT NULL` with no `Safe because:` |
| `stray-layout` | per file of server code outside `server/db/`, the lines that make a table or a column (FIX-100) | `CREATE TABLE`, or `ALTER TABLE` … `ADD COLUMN`, counted per file. A new one is a file in `server/db/changes/` |
| `person-inserts` | per file of server code outside `server/core/newPerson.js`, the places that add a person (FIX-98) | `INSERT INTO donors`, in any case, quoted, with its schema, split over lines or built from two strings; comments are left out. The whole file is read, and it is counted per file. **Left out on purpose:** `scripts/` (seeds and repairs, which write their own rows), and a stored row put back whole (`jsonb_populate_record`), which is an undo and adds nobody new. It can't see a table name built at run time. A new door calls `newPeople` |
| `big-images` | none (it is a hard rule, not a ratchet) | any committed image over 500 KB outside `client/src/assets/` and `assets/` |
| `root-js` (`scripts/ci/root-ratchet.js`, HOUSE-1) | `root-js.json`: the allowed root files with their reasons, and the files still waiting to move | `git ls-files` with no `/`, ending `.js`; a file in neither list fails, and a file gone from the root must leave the list (`--update`, which never adds one) |

A pattern match will miss things and catch some innocent lines. That is the trade: it is a
ratchet, so a false positive that already exists is in the baseline, and a new one costs the
author a minute to reword or a reviewer a line to accept with `--update` and a reason in the PR.

## CI

- **A PR that changes only `docs/**` or `*.md`** runs the guards job (lint and the arch-check)
  and not the battery. The `test` job is skipped and reads as skipped, not as passed.
- **A move-only build** runs on a branch named `split-*`. There `scripts/ci/route-diff.js --strict`
  must find no change in any route, and `tests/house1-equivalence.test.js` (HOUSE-1) must find every
  answer the same: the real-shaped org is read by main's tree and by the PR's (every GET route it can
  fill, every figure source the answers name and every source in the registry), and any field that
  differs, beyond the volatile ones it lists, fails the battery.
- **Main's skipped test job is deliberate.** On a push to main, `tree-check` skips the battery
  when the exact tree (`git rev-parse HEAD^{tree}`) already passed on its PR. A squash of a green
  PR is that tree, so testing it again buys nothing; a merge that resolved a conflict is a new
  tree and is tested in full. The deploy jobs accept either a green battery or that skip.
- **The perf suites** (`perf-app`, `perf-giving`) keep their strict millisecond budgets on the
  local battery. In CI (`CI=true`) a budget miss is reported as a warning, not a failure: a
  shared runner's speed varies more between runs than the budgets allow for, and a perf
  regression is caught by the local battery a build runs before it merges. The suites still
  fail in CI on a wrong answer, an error or a timeout.
