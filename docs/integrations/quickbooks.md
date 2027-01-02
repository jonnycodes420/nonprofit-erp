# QuickBooks Online: the sync, and the answers for Intuit's app assessment

Read this when you touch QuickBooks sync (`qboSync.js`, the `/qbo` routes in
`server/finance/`, `client/src/components/QboSync.jsx`) or when you fill in
Intuit's app assessment. PARITY-2 Part 5.

## What it does

- An org connects QuickBooks Online through Intuit's OAuth 2.0 (INT-OAUTH's
  one flow, `shared/oauth.js`, provider key `intuit`). Steward asks for one
  scope: `com.intuit.quickbooks.accounting`.
- In Settings, Connections, QuickBooks, staff map each fund, campaign and
  appeal to an income account and an optional class, and choose a deposit
  account and a Stripe fees account. The lists are the company's own chart of
  accounts and classes, read through the query API. Typed text is the fallback
  only when QuickBooks cannot be asked.
- The Pending list shows every gift waiting, with donor, amount, date and
  where it will land. Sync, Sync all and Skip. Nothing is sent until a person
  presses Sync, unless the org's admin turns auto-sync on (hourly, the same
  engine, as `system:qbo/auto-sync`, and off whenever `DISABLE_BACKGROUND_TICKS=1`).
- The panel opens with four totals that every gift since the start day is in exactly one of: in QuickBooks, waiting to send, needs you, not
  going (`server/qbo/standing.js`, FIX-296). What needs somebody is listed with its reason and its button.
- Before the first send Steward asks how card money reaches the bank: one deposit for each payout (recommended), or one sales receipt for
  each gift (`server/qbo/bankChoice.js`). Nothing goes until it's saved.
- Each gift becomes one SalesReceipt (`POST /v3/company/{realmId}/salesreceipt?minorversion=75`),
  with the donor matched to a QuickBooks customer (the same email and name, or
  a name nobody else could be; anything less is asked about in Pending) or
  created as one. Income posts through one service Item per mapped
  income account. If the org chooses, each payout becomes one Deposit
  instead: a line per gift and the processor fee as one negative line.
- The result and the QuickBooks id are kept on the gift
  (`gift_bookkeeping_syncs`), with a link out:
  `https://app.sandbox.qbo.intuit.com/app/salesreceipt?txnId=<id>` in the
  sandbox, `https://app.qbo.intuit.com/...` in production.
- Errors are sentences with a Retry, never codes (`plainError` in `qboSync.js`).
- Disconnecting revokes the token at Intuit, drops it in Steward, and keeps the
  history. The bookkeeper file (FIX-BOOKS) stays for every org that does not connect.

## Every kind of money (QBO-2)

| What Steward records | What QuickBooks gets | Where it lands |
|---|---|---|
| One-time gift | one sales receipt | the campaign's account, else the fund's |
| Recurring, matching, peer-to-peer gift | one sales receipt | the account chosen for that kind, else the campaign's (a fundraiser's gift carries its campaign), else the fund's |
| Event ticket, membership, auction purchase | one sales receipt, two lines: the gift part, and the value given back | the gift part as a gift; the value on the account for that kind of sale |
| Sale at the register, without its donation lines | one sales receipt | "Auction and store sales" |
| Refund, whole or part, or a dispute lost | one refund receipt | the accounts its gift went to, in the same shares |
| Stripe payout, in deposit mode | one deposit for what reached the bank: gifts, refunds, fees | each line as above; fees on the fees account |
| PayPal or Square payout, in deposit mode | one deposit per payout somebody named on the gifts, less the fees on file | the same |
| Voided in Steward after it was sent | nothing; Pending names it, with the link | a person voids it in QuickBooks |
| A gift changed after it was sent | nothing by itself; the panel lists it, and an admin's Update QuickBooks changes that one sales receipt | the same entry |
| In-kind, stock | nothing; Pending says they aren't sent | the bookkeeper enters them |

- `server/core/incomeKinds.js` says what a gift row is; `server/qbo/kinds.js` names the kinds. Each can have an account, a class and a location.
- A sale with no account waits and says so. It never lands on a donation account.
- A gift refunded before it was sent goes at what is left, and that refund is never sent.
- A payout whose lines don't add up to what reached the bank is held, with the difference named. Never rounded.
- Refunds and register sales are kept in `bookkeeping_entries`, claimed before the call like a gift (`server/qbo/entries.js`). What Stripe
  took back is kept in `gift_refund_facts`, because the gift row it came off keeps no trace. Payouts: `processor_payouts`, read by `server/connections/stripePayouts.js`.
- PayPal and Square don't show Steward which gifts a payout held. In deposit mode a register sale is held for the same reason.

## The morning check (BOOKS-1)

- At 5 AM in the org's own time (`processBooksMorning`, every 15 minutes it looks for orgs past 5 with no check today; up
  to three tries, two hours apart, if QuickBooks can't be reached), and when an admin presses **Check now**. It runs where
  QuickBooks is connected, the founder's flag is on and `orgs.qbo_morning_check` is on (on by default, the admin's switch).
- It **only reads**: sales receipts, payments, deposits and refund receipts dated since the last check, whatever changed there
  since (`MetaData.LastUpdatedTime`), and whatever was still open last time. Only lines on a donation account: the income
  accounts ticked for reading, or mapped for sending. `server/qbo/morningCheck.js`.
- It compares them with gifts on a deposit in Steward, in this order: what Steward sent or read, by its QuickBooks id; then
  amount, date (three days) and payer, with the matcher the read uses (`qboRead.matchLines`, the only one); then sets that
  add up exactly (one gift entered as two deposits, one deposit entered as lumps, before or after its fees).
- Finance shows **Agree**, **In QuickBooks, not in Steward** and **In Steward, not in QuickBooks**. Agree plus the second is
  every cent QuickBooks held for the days looked at; a check that doesn't add up shows no figure.
- **Record this gift** writes one gift through `recordGift`, on the person somebody picks, once per QuickBooks line
  (`qbo_read_gifts`). It sends nothing to QuickBooks. A refund or a payout is never offered as a gift.
- What was sent is compared whole: a ticket's value, a refund and a payout's fees too. A refund not sent yet is under In Steward, not in QuickBooks.
- What it can't see: journal entries, gifts not deposited yet, sales at the register not sent yet.
- Everything is kept by company (`realm_id`). Disconnect stops it and the card says so. Another company starts with no
  mapping, no check and no sent list. The same company again has its accounts, its start day and its sent list
  (`lastMapping.js`); auto-sync is off after every connect.

## What Sync shows first (BOOKS-1)

Every press of Sync, Sync all or Send to QuickBooks opens the list of what will be written (`POST /qbo/sync/preview`,
`syncPlan.js`): each row's account, class and amount, and the total. Send passes the same list back. If any gift on it was
edited, re-mapped, sent or joined by another in its deposit, **nothing** is sent. A gift with no account stays in Pending
with its sentence. So does a gift the morning check already found in QuickBooks, because sending it would enter it twice;
pressing Sync on that one gift still lists it. Auto-sync has no list: it is the admin's standing yes.

## The rules

- **A gift goes to QuickBooks once.** Steward's own row, unique on (org, gift,
  vendor, company), is claimed before the call. The request number and the exact
  entry are saved on it, and then it goes (`server/qbo/tries.js`, FIX-296). A try
  with no answer is finished as it was, with the same number and the same entry,
  before anything new is made from that gift. One more than an hour old is looked
  for in QuickBooks first. If it can't be told, nothing goes and a person looks.
  `tests/parity2-qbo-sync.test.js` and `tests/fix296-qbo-once.test.js` guard it.
- **An entry is changed only by an admin's press, one gift at a time** (`server/qbo/changed.js`). Steward reads it first, and sends
  nothing when it no longer says what Steward sent, is on a bank deposit, is in a closed period, or has a refund. Never by auto-sync,
  in bulk or by Atlas. Nothing is ever voided or deleted. `tests/fix296-qbo-matches.test.js` guards it.
- **An outage is about no gift.** A 429, silence, or a 5xx on two different
  entries in a row stops the run; a 5xx on one sets that one aside. What
  waits stays waiting, nothing is marked failed, and the panel says when Steward
  tries again (`server/qbo/outage.js`). It doesn't count toward the pause of three.
- **The sign-in is renewed once**, whichever server asks (`server/shared/renewSignIn.js`).
  "Connect it again" is said when Intuit answers and won't renew it, never when
  it is down, busy or silent.
- **No default account.** A gift whose campaign and fund have no account stays
  in Pending and says which mapping is missing. A mapped campaign wins over the
  gift's fund; class follows the same order.
- **Only real money.** Samples, stock and in-kind never go (the
  `NON_CASH_TYPES` list in `depositsFile.js`), nor gifts before the start date.
  A refund goes only when its gift went.
- **Behind the founder's flag.** `orgs.qbo_sync_enabled`, set only by a super
  admin (`POST /admin/orgs/:id/qbo-sync`, the toggle in /admin). Off, the
  QuickBooks card is not offered and the Intuit consent screen will not open.
  A connection that already exists is never hidden.
- **The demo sends nothing.** Harborlight's connection holds no token and is
  marked `demo`; Sync answers that it is an example connection.

## Environments

| | Sandbox (staging) | Production (live) |
|---|---|---|
| `INTUIT_API_BASE` | `https://sandbox-quickbooks.api.intuit.com` | `https://quickbooks.api.intuit.com` |
| Link out | `app.sandbox.qbo.intuit.com` | `app.qbo.intuit.com` |
| Keys | Development keys from the Intuit app | Production keys, issued after the assessment |

`INTUIT_ENVIRONMENT=sandbox|production` overrides the guess from the base.
Staging's walk org is put on the sandbox by `scripts/ops/staging-qbo.js`, which refuses any other base.
Locally and in CI, `INTUIT_API_BASE` points at the stub the test starts.

## Answers for Intuit's app assessment

Jonathan submits these in the Intuit Developer portal (the app's "Get
production keys" questionnaire). Each answer below is true of the code as
shipped.

**App name and purpose.** Steward, a donor stewardship CRM for small
nonprofits. With the org's consent it writes each donation it has recorded
into the nonprofit's own QuickBooks Online company as a sales receipt (or a
bank deposit per payout), and each refund as a refund receipt, so the bookkeeper does not retype gifts.

**Scopes.** `com.intuit.quickbooks.accounting` only. No payments scope, no
OpenID or profile scopes.

**What is read from QuickBooks.** The chart of accounts, classes and locations (for the
mapping lists), customers by email or display name (to avoid duplicates), and
items by name (Steward's own "Steward gifts" service items). Where the org turns on reading gifts or the morning check:
the entry of a gift that was changed after it was sent, deposits dated since it, and the company's preferences (whether classes are on, and the day the books are closed through); and, for the check,
sales receipts, payments and the invoices they pay, deposits and refund receipts, to match them to gifts in Steward.

**What is written to QuickBooks.** Customers (one per donor, only when no
match exists), service items (one per mapped income account), sales receipts
(one per gift or register sale), refund receipts (one per refund of a gift that
was sent), and deposits (one per payout, only if the org chooses that mode). A sales receipt Steward made
is updated only when an admin presses Update QuickBooks for that one gift, after seeing both sides. Nothing else is ever updated, and nothing is deleted or voided.

**When it writes.** Only when a staff member presses Sync, or when the org's
admin has turned on auto-sync. Never on connect.

**Data use.** Data read from QuickBooks is used only to show the mapping lists
and to match donors to existing customers. It is not sold, shared, used for
advertising, or used to train any model.

**What Steward stores from QuickBooks.** The company (realm) id; the account
and class ids and names the org chose; the id of each customer, item, sales
receipt and deposit Steward created or matched. Where the org reads gifts or
has the morning check on: the donation lines looked at (id, date, amount, and
the customer's name when no gift in Steward matches). A check's lines are deleted
after 90 days. No QuickBooks financial reports, balances or other transactions
are stored.

**Where tokens are stored and how they are encrypted.** The access and
refresh tokens are stored only in Steward's PostgreSQL database, on the org's
connection row (`bookkeeping_connections.credentials_sealed`), sealed with
AES-256-GCM. Each envelope has its own random salt and IV, the key is derived
with HKDF-SHA256 from a master key (`STEWARD_CREDENTIAL_KEY`) held only in the
server's environment on Railway, and the org id is the additional
authenticated data, so a token copied to another org's row will not open. A
database constraint refuses any unsealed value. Tokens are never logged, never
sent to the browser, and never sent anywhere but Intuit. Access tokens are
refreshed five minutes before expiry, and a rotated refresh token is resealed
at once.

**Transport.** HTTPS (TLS 1.2+) everywhere: browser to app, app to API, API to
Intuit.

**Access control inside Steward.** Only an org owner or admin can connect,
map, sync, skip, check or disconnect. Staff can record a gift from the check. Every action is recorded in the org's audit log
with the person (or `system:qbo/auto-sync`) who did it. Each org sees only its
own connection; this is covered by the tenant isolation battery.

**Data retention and deletion on disconnect.** Disconnecting revokes the
refresh token at Intuit's revoke endpoint
(`https://developer.api.intuit.com/v2/oauth2/tokens/revoke`) and deletes the
sealed tokens from Steward immediately. The record of which gifts were sent
(QuickBooks ids, dates, who pressed Sync) is kept as the org's own bookkeeping
history, and nothing is deleted from QuickBooks. When an org closes its
Steward account, its rows, including that history and the customer matches,
are deleted with the org. A request to privacy@stewardapp.dev deletes them
sooner.

**Redirect URIs.**
- Production: `https://www.stewardapp.dev/oauth/intuit/callback`
- Development (sandbox keys): `https://staging.stewardapp.dev/oauth/intuit/callback` for staging, plus `http://localhost:4173/oauth/intuit/callback` for local testing if wanted.
- `/oauth/quickbooks/callback` works too (`providerKeyOf` in `shared/oauth.js`): whichever is in `INTUIT_REDIRECT_URI` must be registered at Intuit, letter for letter.

The redirect lands on the app (a page), which finishes the exchange with an
authenticated POST and a signed, single-use state tied to the org and the
admin who started it.

**Launch and disconnect URLs.** Connect starts from Settings, Connections,
QuickBooks (`https://www.stewardapp.dev/dashboard?tab=settings&sub=connections#books`);
Disconnect is on the same card.

**Host domain.** `www.stewardapp.dev` (app) and
`nonprofit-erp-production.up.railway.app` (API).

**Privacy policy URL.** `https://www.stewardapp.dev/privacy`
(also served at `/privacy`).

**End-user licence agreement / terms URL.** `https://www.stewardapp.dev/legal/terms`
(also served at `/terms`).

**Security page.** `https://www.stewardapp.dev/security`.

**Support contact.** `https://www.stewardapp.dev/contact`, and
jonathan@stewardapp.dev. Privacy requests: privacy@stewardapp.dev. Legal:
legal@stewardapp.dev.

**Error handling.** Every QuickBooks fault is translated into a plain sentence
with a Retry. 401s trigger one token refresh; a 429 or 5xx stops the run, and
the next one, a person's or the hourly one, goes on from there, with the same
`requestid` and the same body where the outcome was unknown, so a retry never
duplicates a transaction. The `intuit_tid` of a failing call can be
added to the logs if Intuit support asks.

**Minor version.** 75.

## Before production

1. Walk the sandbox end to end on staging (`docs/needs-jonathan/QBO-2.md`). A stub proves the
   arithmetic and the once-only rule; only the sandbox proves Intuit's boundary.
2. Submit the assessment with the answers above.
3. Set the production variables (see `NEEDS-JONATHAN.md`), then turn
   `qbo_sync_enabled` on per org from /admin.
