# Architecture

Read this when you touch the stack, env vars, project layout, `server.js`/`db.js`/`routes/`/`shared/`, the schema, org scoping, the actor stamp, API keys, assets, export or scale.

## Rules

- **FIX-304 (2027-01-02): a file held back from the top is looked up once, with `lazy()`** (`server/shared/lazy.js`). A `require()` inside a
  function that runs on every request costs about 0.1 ms each time; a donor's page made 600 of them.
- **FIX-304: a page's own parts take a short list of routes** (`server/shared/shortWalk.js`), and only they do: a request from outside always
  takes the whole list. The short list leaves out a route only when its first word is written out and different. Never leave out a check.
- **FIX-254 (2026-12-30): a new way to connect a company asks the one demo rule**, `refuseDemo` in `server/orgs/mayConnect.js`, before
  anything leaves Steward. Whether a card can be taken is `orgLinked`, in the same file.
- **FIX-80 (2026-12-22): a person's work goes first on the queue, and bulk work keeps moving.** A job's priority says
  whose it is (`jobQueue.PRIORITY`): an erasure's Insights rebuild NOW (0), Insights 1, an undo 2, what follows a person's
  own action PERSON (3), periodic jobs 5, and what follows an import, a sync, an undo or a backfill BULK (7). The relay
  decides bulk from the event (`outbox.bulkOf`: an importId, a history read, a bulk door, or more than 50 people); a new
  bulk door goes in `BULK_DOORS`. Per org, bulk takes at most cap - 1 places, and while bulk waits a person's work takes
  at most cap - 1 too, so neither starves the other. The claim counts running rows once per org and skips an org at its
  cap before choosing; never put a per-row count back inside the pick (1.4 s a claim with 5,000 waiting). An undone
  import closes its waiting jobs (`outbox.closeImport`).
- **PRODUCTS-1 (2026-12-16): Steward is six products on one shared core, and stays one app, one deploy and one database.**
  Core holds people, gifts and the ledger, funds, sign-in, orgs, audit, the figures, Data Health, the timeline and signals.
  Money, Outreach, Programs, Imports and Atlas sit around it. Every module and table has one product
  (`docs/architecture/products.json`; `node scripts/ci/products.js` draws it in `.generated/products.md`). The boundaries are on code, so two builds can work at once;
  they are never on data, because every part of Steward learns from the rest. **Signals are how products learn from each
  other:** a product writes what it noticed about a person to Core, from the after-change step, and every product reads the
  whole person from Core. A product never reads another's tables or imports its modules (`cross-product` in `arch-check`:
  today's crossings are the baseline, a new one fails). A new signal kind goes in `products.json` `signals` with its sentence, in the same PR.
- **SIGNALS-1 (2026-12-17): how a signal is written and read.**
  - **Written** by `server/core/signals.js` only, in the same transaction as the row it is about (`together`, `wrote`, or `{ on: client }`), so neither is ever saved without the other. One per kind and source row; told twice is one.
  - **Facts are cents, dates, ids and counts, never words anybody typed.** A name or a note is read from its own row when it is shown, so an erasure has one place to clean.
  - **Read** with `signalsFor(personId)` or `recentSignals(org)`. Each product states its own rows as signals too (`server/<product>/signals.js`, registered in `server/boot/signalReaders.js`), so what was there before this build is read with no backfill. Another product's table named in your SQL fails CI.
  - **Core's rules:** a merge moves them and says `people.merged`; an erasure deletes them and leaves one nameless `person.erased`; `forAsk` leaves out anybody who has died or asked not to be contacted; undoing an import removes its signals.
  - **A person reads them** as the sentences in `shared/signalLines.js`, on the timeline and from Atlas, each with the row it opens. A kind with no sentence is not shown.
- **HOUSE-2 (2026-12-14): look in the census before you write a figure.** `shared/numberCensus.js` `FIGURE_MODULES`
  lists every module that works out a figure, with the one thing it answers. A new figure's module is added to the
  census in the same PR; `arch-check` (`figure-census`) fails one it doesn't list.
- **HOUSE-2: one file decides which rows count as money.** `MONEY`, `GIFT`, `LIVE` and their parts (`KEPT`,
  `NOT_REFUNDED`) are defined in `shared/numbers/money.js` only (`money-predicates`). A bare `amount > 0` on a gift
  row keeps a gift refunded in full, so the reads that still have one only go down (`bare-gift-rules`).
- **HOUSE-2: a file never comes down, or fails to, in silence.** A file the server makes goes through
  `client/src/lib/downloadFile.js`, bytes the page already holds through `client/src/lib/saveFile.js` (no app
  imports, so public pages use it too). Neither throws: both tell `say` what happened, and `say` is the line at the
  foot of the screen unless the caller has its own place for the sentence (`silent-downloads`).
- **ANALYTICS-1 (2026-11-26): product analytics goes through `client/src/lib/analytics.js` only.** Screens call
  `lib/analyticsDoor.js` (a queue), which alone loads it. It is the one importer of posthog-js, loads it lazily after the page settles, and runs only on the production hosts, never under a
  test browser and never on a donor's pages. A new event is added to `EVENTS` and sent with `track(name, props)`;
  props are counts, kinds and flags, never a person's name, contact, money or words (`clean()`, and
  tests/landing2-marketing.test.js §20 scans every call). Replay masks all text and every attribute but layout (`replayAttr`); a new attribute replay must keep is added to `REPLAY_KEEP`, never one that can hold a person.
- **FIX-100 (2026-12-27): every database says which changes it has taken.** (Takes over from RULES-1's
  `ddl/builds/`.) A new database change is its own file in `server/db/changes/`, named `YYYY-MM-DD-<brief>.js`; its
  README has the form. Boot runs each one once, in name order, in one transaction with the line it writes in
  `schema_changes`, so a change that fails leaves nothing and is tried again at the next start.
  - **A file on main is never edited, renamed or deleted.** A repair is a new file. `scripts/ci/schema-changes.js` refuses
    it in CI; an edited file that reached a database is reported in the log and as an ops alert, never run again.
  - **`server/db/ddl/` is closed.** It is the start every database shares, one line named `baseline`, held by a
    fingerprint in `docs/architecture/schema-baseline.json`. A new database runs it, then the changes.
  - **The layout a build leaves must work for the build before it,** because the old build serves while the new one starts,
    and after Roll back. A drop, a rename, a type change or a `SET NOT NULL` needs a `// Safe because:` line.
  - **One process changes a database at a time.** The other waits, and `/ready` says so.
  - Making a table or a column anywhere else outside `server/db/` only goes down (`stray-layout`).
  - `/health.schema` names the last change, how many ran, how many wait, and the layout's fingerprint. `npm run status` shows
    staging's beside production's.
- **SCALE-6 (2026-11-20): JIT is off on every application connection, and a whole-org read
  never asks a person's giving unit per row.** The main pool starts each connection with
  `-c jit=off` (`server/db/pool.js`; the set-wise pool already did, FLOWS-16). Where Postgres has
  LLVM (CI's `postgres:16`, staging, prod), a statement estimated over 100,000 was compiled on
  every run: 2.1 s of the 2.7 s `/donors/counts` took on the nightly's Postgres, 0.5 s of the Donors
  page's 1 s, 4 s of a report's 4.4 s. The local Homebrew Postgres has no JIT, which is why the
  laptop never saw it (`SELECT pg_jit_available()`). And a read over every person of an org
  (`donorStatus.statusSql`, `peopleCounts.countsSql`, any status filter) joins the giving unit
  (`lapse.unitSetsSql`), the stored on-time date (`lapse.ON_TIME_JOINED`) and an overdue pledge
  (`lapse.overdueSetSql`) set-wise; `lapsedSql`/`lapsingSql`/`pledgeHeldSql` take them as `unit`.
  The one-person form (`statusFor`, the profile) still reads them where they stand, and
  `tests/scale6.test.js` §1 holds the two byte-identical and fails on a per-row SubPlan over
  those tables. A measured exception: the Lifetime sort stays per row, because 25,000 index
  probes (186 ms) beat one grouped read of the org's gifts (259 ms).
- **REDTEAM-2 (2026-11-07): SQL text comes only from the code.** A statement that takes anything
  from a request is written with the `sql` tag (`server/db/sql.js`): every `${value}` is a bound
  parameter, a `${Sql}` splices in with its own values, a table or column name goes through
  `sql.id(name, fixedList)`, and a request may only *choose* among texts the code wrote
  (`sql.pick(key, table)`). There is no raw door. `query`, `run`, `queryTx`, `runTx` and
  `querySetwise` take a `Sql` as well as `(text, params)`. A list of ids is one bound array
  (`= ANY(?::text[])`), never a `?, ?, ?` list built into the text. Semgrep's SQL rules have no
  baseline (`scripts/ci/semgrep-sql-gate.sh`): a new hit fails CI. The few hits still open are
  listed by line in `scripts/ci/semgrep-sql-open.txt`, each with its reason, and the list only shrinks.
- **REDTEAM-2 (2026-11-07): the database's certificate.** Every app pool takes its TLS from
  `server/shared/dbTls.js`. With `PGSSLROOTCERT_PEM` (the CA's PEM text) or `PGSSLROOTCERT_PATH`
  set, the server's certificate must chain to it and name the host dialled, or the connection is
  refused; a CA that is set but unreadable stops the boot. Unset, it is encrypted and unchecked as
  before, `/health.dbTls` says `"unverified"` and `npm run status` warns. `DB_SSL=disable` turns TLS
  off (CI and the scratch stack). Never commit a certificate (`tests/db-tls.test.js` makes its own).
- **STALE-1 (2026-11-05): one refresh, everywhere.** A view that shows a figure re-reads it through
  `client/src/lib/changes.js`: `useChanged(kinds, fn, ids)` or `useChangeRev(kinds, ids)`, never its
  own window event or a write-path regex. A new write route gets a rule in `kindsOfWrite` if no rule
  names it (a write no rule names is "other" and re-reads nothing). Server-side changes reach the
  screen through the bell's change marks, so no view polls on its own.
- **LIVE-2 (2026-11-23): the server says what a write changed.** Every non-GET answer carries
  `X-Steward-Changed` (topics, or `none`), built from the tables the request's statements and their
  triggers wrote (`server/shared/changedTables.js`), and `apiFetch` announces those topics; the
  `kindsOfWrite` URL rules are only the fallback for an answer without it. A table's topics are named
  once, in `shared/changeTopics.cjs`, which the bell's worker marks use too. A new table with
  `org_id` gets a rule there or a SILENT entry, or the tenant matrix fails
  (`tests/lib/changedHeaderGuard.js`). Don't reach past `requestLimits.checkout` for a request's
  connection: a statement on a connection it didn't check out is not in the header.
- **FRESH-4 (2026-11-27): any write re-reads every surface on screen; kinds only order it.** A write
  from this tab, or another tab on the same org (the BroadcastChannel), reaches every mounted
  `useChanged` / `useLive` view: the views its kinds name re-read at 120 ms, every other one in the
  same round by `WIDE_MS` (250 ms). Every such change carries `wide: true`, and a view's own test
  never vetoes it (if a view filters a change, `c.wide` passes). An answer whose header says `none`
  reaches nobody; the worker's marks and `told()` reach only their kinds, as before. The cost is
  capped by visibility, never by skipping: a page in a hidden tab re-reads when it is shown. The tab's
  own write is the exception (FIX-87): it re-reads at once, shown or hidden. A route that removes or cancels is
  held to naming a table a screen hears (`tests/lib/removals.js`, stale2 §D).
  A server answer a screen reads after a write is never older than the write: a stored answer
  follows REPORTS-SPEED-1's rule (never served stale), and a row the queue rewrites after a change
  (a person's scores) is computed on the fly while that rescore is waiting or running
  (`server/donors/scoresPending.js`). A new cache that a GET reads gets the same: cleared before
  the write's answer, or bypassed until its refresh lands. The guard is the browser walk in
  `tests/stale2.test.js` §K, with a census (§M) of every write route in the families it walks.
- **SCALE-6 (2026-11-20): no request waits long for a connection, and the web keeps two.**
  A web request whose statement has waited `CONNECTION_WAIT_MS` (3 s) on the pool itself answers
  503 `{ code: "busy" }`, "Steward is busy, try again.", with `Retry-After: 1`; the browser asks a
  read again once and never resends a write (`client/src/lib/busyRetry.js`), since a busy answer
  can come after some of a write's statements ran. Seconds in which the process itself was busy and read no
  answers don't count. A wait on the request's own places (its
  `PER_REQUEST` cap) is not a busy pool and keeps the scope's limit. In the web process,
  work outside a request (a tick, an after-change pass after the answer, boot) takes a main-pool
  connection only while `WEB_RESERVED_CONNECTIONS` (2) stay free and no request waits; work
  that already keeps one goes first and may use one more (FIX-166, below). The worker keeps its whole pool.
  `/health` counts both (`busyAnswers`, `backgroundWaits`). (`server/shared/requestLimits.js`)
- **FIX-166 (2026-12-28): work that keeps a connection isn't kept waiting behind work that doesn't.** Keeping one means a
  lock, a transaction or a client held for a callback (`requestLimits.holding`; `keeping` marks it), and it ends when the
  connection goes back: a timer or anything left running keeps nothing and waits like new work. A holder waits for nine in
  use, not eight. When pages alone keep it waiting for `CONNECTION_WAIT_MS`, it joins their line, as long as background work
  has fewer than nine. After `HOLD_WAIT_MS` (60 s) it gives up as "busy", one at a time, a second apart, never within a
  second of somebody in the line being let in, with a `[conn-hold]` line that says what gave up and who holds what. That is the last resort, never the cure: work that needs
  two or more connections at once takes a turn before it asks for the first (`server/shared/places.js`).
- **FIX-166: a check of an organization's journeys takes its turn, and its lock in the turn.** `journeyTurn(orgId, fn)` in
  `server/outreach/journeyTurn.js` does both; never one inside another. The lock is tried, never waited for there: a check
  that can't have it gives its place back and takes a turn again. The number is worked out from the pool.
- **FIX-234: a time limit set for one piece of work is put back by the function that set it**, however the work ends: `RESET lock_timeout`
  in a `finally`, and `requestLimits.putLimitBack(client)` for `statement_timeout`, never `RESET statement_timeout` (that means no limit,
  while the request's own is believed to be there). `tests/gift-summary.test.js` §limits scans for it.
- **FIX-166: long work a request waits for, but could finish without, runs outside it** (`requestLimits.outside`), or the
  request's three-second limit stops it half way. Say what it writes first (`alsoWrites`), so her screens still re-read.
- **FIX-233 (2026-12-29): a row everybody shares isn't written inside a long transaction.** A job with one waiting row for the whole
  organization, asked for inside an import, makes every other gift wait until the file is in. Ask through
  `afterCommit(key, fn)` (`server/db/query.js`): once the transaction has committed, never when it is rolled back, at once when
  there is none. Only for work that is safe to lose; a gift's own jobs stay in the transaction. `outbox.onRelayed` listeners get this already.
- **SCALE-6 (2026-11-20): every write in `client/src` announces what it changed.**
  `scripts/ci/write-announce-scan.mjs` reads every `apiFetch(path, { method: POST|PUT|PATCH|DELETE })`
  and asks `kindsOfWrite` what it announces. A write that announces nothing ("other") re-reads no
  screen. The 306 that did when the check was added are a baseline that only shrinks
  (`write-announce-baseline.json`). `tests/scale6.test.js` §3 fails on a new one, and on a screen
  in the table below that stops hearing its write (each screen's kinds are read from its own
  `useChanged` line). A new write gets a rule in `kindsOfWrite`, or goes in `writeToRead.js
  NO_SCREEN_READS` with the reason no screen shows what it changed. The table, as the fleet
  named it (W-1112-Volunteers-01X) and as `WRITE_TO_READ` lists it:

  | Write (as the screen sends it) | Announces | Screens that must re-read |
  |---|---|---|
  | `POST /donors/:id/pledges` (pledge saved) | pledge, gift, person, totals | profile pledges and By year; Fundraising; Finance |
  | `PUT /pledges/:id/installments` (pledge payment) | pledge, gift, person, totals | profile pledges; Fundraising; Finance |
  | `DELETE /gifts/:id` (gift deleted) | gift, person, totals, fund | profile header, Giving tab, By year; Home portfolio card; Donors portfolio totals and Team; Fundraising; Finance |
  | `POST /donors/:id/gifts` (gift recorded) | gift, person, totals, fund | the same, and Team's totals: the people it names are re-read into the whole-org list (`Donors.jsx`) |
  | `POST /donors/:id/volunteer-hours` | volunteer, person | Volunteers header, counts and Recent shifts; profile volunteer hours |
  | `POST /events/:id/attendees` (guest added) | event, person | the event's attendee list; every event card's summary; the Events list |
  | `POST /tasks/:id/complete` | task, person | sidebar Tasks badge; Tasks |
  | `POST /drift/:id/done`, `POST /plan-steps/:id/done` | task, person | sidebar Tasks badge (a drift row's next step is a task) |
  | `POST /home/owners/assign` | person, totals, task | Home portfolio card; Donors portfolio totals |
  | `POST /deleted-records/...` (restore) | every person kind | every list of people, gifts, pledges and tasks |
- **IDS-1 (2026-11-03): a new row id is `newId(prefix)`** from `server/shared/newId.js`: the prefix,
  `_`, and 20 hex (80 bits). Never `uuid().slice(0, N)`: 8 hex is even odds of a duplicate key at
  ~77,000 rows (the arch-check's `short-ids` rule is a hard 0). Old short ids stay as they are, so a
  check on an id's shape accepts both lengths (`et_`: 12 or 20 hex, `wid_`: 8 or 20).
- **SECURE-2 (2026-10-29): what a log may hold.** Every log line and every Sentry event goes through
  `redact.js` (console is wrapped at boot; Sentry's beforeSend, beforeSendTransaction and
  beforeBreadcrumb). Kept: request id (X-Request-Id), route, status, timing, org id, user id. Gone:
  emails, names, phones, street addresses, full IPs, tokens, cookies, bodies, secrets. A new log line
  names a record by its id, never by a person's name. Every write passes `middleware/fieldCaps.js`
  (caps by field name; imports exempt). No list route answers more than 500 rows; a screen that
  wants everyone pages through (`client/src/lib/pages.js`). The app's script CSP is enforced from
  vercel.json, and the smoke walk fails on any violation.
- **SECURE-1 (2026-10-28): the security floor.** Every API answer carries nosniff, Referrer-Policy,
  HSTS and `frame-ancestors` limited to Steward's own origins (server.js, beside `cors()`, which now
  has `maxAge: 7200`). A page an org embeds replaces it with `frame-ancestors *`; a stored file is
  served with `assetStore.ASSET_CSP` (sandbox). The staff app refuses to draw inside another site's
  frame (client/src/main.jsx `STAFF_PATHS`). A large JSON parser (`bigJson`) runs only for a request
  with a validly signed session token; everyone else gets the 5mb global parser. A server whose
  database is not on loopback will not start without `JWT_SECRET`, or with a development value from
  the repo, and warns under 32 characters (auth.js `jwtSecretProblem`). A stored website is
  `webAddress()` (http(s) or nothing). Invite links, Atlas and import previews have their own
  limiters. The guard is `tests/security.test.js`.
- **Code that both client and server run lives in `shared/` as ESM, never in `client/src/lib/`.**
  `.railwayignore` strips `client/` from the backend artifact, and `shared/package.json` declares
  `"type":"module"`. (BUILD-79)
- **The server reaches a `shared/` module only through dynamic `import()`.** It caches the module
  in a promise or loader function beside the first use, because server.js is CommonJS. (BUILD-79)
- **A `shared/` module the client imports must not import root CommonJS such as `orgTime.js`,
  because Rollup refuses it.** Mirror only the fields the client needs, and pin that mirror to the
  real registry with a Node test. Settings.jsx's `DIRECT_ORDER` is the example. (BUILD-91)
- **`git add` a new root module before pushing.** `deploy-shape` builds the artifact from
  `git ls-files` minus `.railwayignore`, so an untracked file becomes `ERR_MODULE_NOT_FOUND` in
  prod. (BUILD-84, BUILD-90, BUILD-94)
- **Require a directory's `index.js` by its full path (`./sources/index.js`).** A bare directory
  require escapes the artifact check. (BUILD-89S)
- **Write schema order as a fresh database runs it.** `initSchema` in db.js runs top to bottom,
  so a new table goes after every table it references. An upgraded database hides the mistake,
  and CI's "Boot the API server" step, which gates both deploys, catches it. (BUILD-88c)
- **Follow `ADD COLUMN IF NOT EXISTS … DEFAULT x` with `ALTER COLUMN … SET DEFAULT x`.** The
  first statement does nothing on a database that already has the column, default included.
  (BUILD-94)
- **Schema failure is fatal at boot, and seed failure is not.** `getDb()` catches `seedData()`.
  Keep seed row ids date-stable, so that an id collision always implies an `ON CONFLICT` match.
  (Demo-seed fix)
- **Scope every read and write by `org_id`, and pass any foreign id from a body or param through
  `orgOwns(table, id, orgId)`.** A foreign id answers 404, never 403, with a body identical to a
  missing row's. (BUILD-13, BUILD-75)
- **The actor's name is the person's name (FIX-57).** `actor(req)` stamps `users.name` (read with the
  session in auth.js), the email only when she never set one, and "Steward support (name)" in a support
  session. Rows written before FIX-57 hold an email; `middleware/staffNames.js` shows a "by" field whose value is
  exactly a staff email of the caller's org by that person's name on the way out. No row is rewritten.
- **Resolve ownership before a feature gate.** A cross-tenant probe must get 404 and not the 503 of
  `aiGate` or a similar gate. Order on a plan-gated write is `requirePlan`, then
  `checkWriteAccess`, so Core gets 403 and a lapsed org gets 402. (BUILD-45, BUILD-99)
- **Every mutating route carries `checkWriteAccess`, and reads never do.** Deletes and every data
  export are also never write-gated, because a lapsed org must always be able to leave with its
  data. (BUILD-03, BUILD-45)
- **`GET /org/export/full` finds every `org_id` table through `information_schema`, so a new
  table exports the day it exists.** Name a new secret column so `EXPORT_WITHHELD_COLUMN` catches
  it (password, token, secret, sealed, hash, api_key, credential, pdf_data). (BUILD-98 switch)
- **What the API does and what /developers says change in the same PR** (FIX-122). The page draws from `shared/apiDocs.js`;
  `tests/fix122-api-docs.test.js` compares it with the `/api/v1` routes and runs every printed example. The limits both use
  are `shared/apiScopes.js` and `shared/apiLimits.json`.
- **Another tool hears about a gift from the `gift.recorded` handler, never from the door that wrote it** (FIX-109,
  `server/connections/webhooksOut.js`). A waiting message holds no name and no email; the gift, the person and the key are read again as it is sent. A paused address
  goes on collecting. Which gifts are told is `giftFacts.js` `fires`; don't write a second rule.
- **Keep the read-only API as two doors with two locks.** `requireApiKey` guards `/api/v1/*`
  only, and `requireAuth` never accepts a key. The org comes from the key's stored row, never from
  a header or query. A revoked key answers the same 401 as an unknown one. (BUILD-98 switch)
- **Fetch an address a person typed only through `safeFetch.js`.** A website, a logo, a spreadsheet
  photo, a webhook endpoint: resolved once, every answer public, the socket pinned to that IP, each redirect
  re-checked. Never `fetch()` a URL from a body, a file or a page. (FIX-43)
- **Store a credential only sealed by `shared/secretBox.js` with AAD bound to the org.** There is
  no plaintext fallback: with no key the route answers 503 and writes nothing. (BUILD-89S,
  BUILD-98 switch)
- **A new insert into an actor table stamps `created_by`/`created_by_name` or is listed in
  `CLASSIFIED` in `tests/actor-stamp.test.js`.** A new actor table joins `ACTOR_TABLES`. (BUILD-75)
- **Only `destroyAsset()`, in assetStore.js's `DESTRUCTION SEAM` block, removes asset bytes.**
  Prune is a 90-day soft delete, and ids are kind-salted by `assetIdFor`. A new pointer site logs
  to `asset_pointer_history` and is classified in `asset-retention`. (BUILD-56)
- **Org deletion does not yet touch the asset tables.** Fold them into the cascade when the
  org-deletion build happens. Remove a test org with `DELETE /admin/orgs/:id`, never by hand.
  (BUILD-56)
- **Design for 25k donors, 200k gifts and 150k interactions per org.** A per-donor aggregate is
  one `LEFT JOIN … GROUP BY`, never a correlated subquery, and a new per-donor lookup gets its
  index in `initSchema`. (BUILD-05)
- **Rate limits: per user when signed in, per IP when not.** A valid bearer token keys the
  general limiter by user (6,000 per 15 minutes); everything else keeps the per-IP 1,000, and the
  stricter per-route limiters (login, forms, portal) sit on top. Never key a signed-in limit by IP:
  an office on one wifi is one IP. Ask why has its own 60 an hour per user. A 429 says when, in one
  sentence. The client shares identical in-flight GETs and keeps a short list of reference reads
  for 60 seconds (`client/src/api.js SHARED_READS`); add a read there only if a write clears it. (FIX-22)
- **A list route paginates with `limit`/`offset` and a whitelisted sort that has an `, id`
  tiebreak.** `GET /donors` keeps the legacy unpaginated array when `limit` is absent. The Home
  stack reads `/donors/summaries`. (BUILD-06)
- **Declare a literal route before its `/:id` sibling** (`/donors/summaries`,
  `/custom-fields/reorder`), because Express matches in order. (BUILD-06)
- **Mount `compression()` on the `/donors` family only**, never app-wide, so that SSE
  (`/ai/stream`) and webhooks are never buffered. (BUILD-06)
- **Keep the 30mb body parser on the import routes only.** Every other route keeps the global
  5mb cap. (BUILD-05)
- **When a unique index is impossible, serialise same-key creates with `withAdvisoryLock(key, fn)`
  from db.js.** Examples are `donor:<org>:<email>` and `import:<org>`. (BUILD-27)
- **Never set a test-only seam in production** (`TEST_MODE`, `DISABLE_RATE_LIMIT`, `*_API_BASE`,
  `RESEND_BASE_URL`, `DISABLE_BACKGROUND_TICKS`, `SESSION_CACHE_TTL_MS=0`). A test-only route checks
  `testMode()`, a function, and 404s otherwise. (BUILD-45, BUILD-84, BUILD-90)
- **Background work is a job on the queue, never a timer in the web process.** A periodic job is
  `every(name, everyMs, run, firstMs)` in routes/jobs.js (or `jobQueue.define` beside its code); work
  for one org or one connection is `jobQueue.enqueue({ name, orgId, key })` with a `handle(name, fn)`.
  A job's `run` returns its promise and lets errors through, so the queue can retry it. Never add a
  `setInterval` that writes: a second replica would run it twice. (SCALE-1)
- **What follows a change is an event and its handlers, never a call that logs and moves on.** A
  door writes its event in the same transaction as its row (`recordGift`'s `gift.recorded` in the same
  statement as the gift; `afterChange()` writes `donor.changed`), and `server/shared/outbox.js`
  relays it onto the queue, one job per handler. A handler is one file under
  `server/<domain>/handlers/`, registered with `OUTBOX.on(type, name, run, { applies })`, idempotent,
  and throws on an error so the queue retries it; after its last try it shows on `/health`
  (`queue.stopped`), `npm run status` and the Admin console's failed jobs. A screen whose figure
  waits on a handler asks `OUTBOX.pending()` and says "Updating…". Tests wait with
  `tests/lib/drainQueue.js`, never a fixed time. (JOBS-1)
- **A job that reads a whole organization takes turns with the others (FIX-303).** `handle(name, fn, { turns: true })`: one runs
  at a time in a worker, over every org, and the next waits as long as that one took (a minute at most), the oldest first. A limit
  per org is not one over all of them: three busy orgs' Insights filled the worker, and what follows a gift waited behind them.
  One at `PRIORITY.NOW` has somebody waiting for it: it is never held and takes no turn, so one may run beside it. Use it only for that. A suite that waits for a build after
  a write waits for its turn too. The nightly load run fails when what follows a gift starts 8 s late at p95 with forty people.
- **Nothing on the queue waits forever (DEPLOY-1).** A row going back to waiting goes through
  `jobQueue.giveBack`, which closes it into a waiting row of the same key instead of breaking the
  one-waiting-per-key index (that broke the reaper for 15 days on prod). A run has a lease (an hour;
  `handle(name, fn, { timeoutMs })` for longer). A waiting type no live worker handles is stopped
  with its reason after a 15-minute deploy grace. `/health.queue.level` is yellow past an hour of
  waiting, red past a day. `scripts/sql/queue-status.sql` and `scripts/ops/queue-requeue.js` are
  Jonathan's.
- **A job closed into another hands over its work, or it is stopped and listed (FIX-149).** `giveBack` does it in the statement
  that closes the job, by the rules in `server/jobs/carryOver.js`; Retry goes the same way. A kind whose jobs share a key and
  carry different work needs a rule there. Better: one key per gift or event, and no rule.
- **A job that takes a lock works on the lock's own connection (FIX-149).** `withPinnedLock(key, fn, { wait, giveUpMs })` in
  `server/db/query.js`. In a job, a lock taken inside another shares its connection. Work done several at once inside one
  job counts together. In test mode a job past the rule says `[conn-rule]` in its log (`server/jobs/connectionRule.js`).
- **A dropped database connection fails the work that was using it, and nothing else (FIX-197).** pg reports one as an "error"
  event, on the pool or on the connection itself, and an event nobody listens for stops the process. So every pool in `server/` is made
  inside `survive(new Pool(...), "name")`. The crash handler stays as it is: any other uncaught error still stops the process. Nothing is
  tried again. The count since start is `/health` → `pool.dropped`, and `worker.pool.dropped`.
- **A lock can go while its work carries on (FIX-197).** In a web request the lock and the work are on two connections. The database must
  stop a second one (a unique key, or a row locked and read again); where it doesn't, call `await lockKept()` (`server/db/query.js`) just
  before Stripe is asked or a transaction commits, and never after Stripe has acted: what it did is always recorded.
- **`worker.js` is the worker service's start command; `WORKER=off` on the web says the same as
  `STEWARD_PROCESS=web`.** (JOBS-1)
- **`STEWARD_PROCESS` decides the role:** unset runs the web and the jobs in one process (how prod
  ran before the worker service), `web` runs no jobs, `worker` runs the scheduler and the jobs. Code
  must work in all three. (SCALE-1)
- **A job whose answer lives in this process's memory is `perBoot` and runs in every process, off the
  queue.** The /health guards (`reconcileStripeVsGifts`, `checkWebhookSubscriptions`) run on their own
  timer `firstMs` after boot in whichever process answers /health, web included (`jobQueue.startLocal`).
  Queued, the run went to whichever process claimed it, so the answer landed in another process's
  memory and /health read `notRun`. It must be read-only: every replica runs it. (GUARDS-1)
- **Nothing a request reads may live only in one process's memory** when a second replica would read
  it differently: rate limits (`rateLimitStore.js`, Postgres), OAuth state (`oauth_states`), an
  import in flight (`import_in_flight`), an alert's hourly mark (`ops_alert_marks`), Atlas's status
  line (`atlas_progress`, SCALE-3), an import's column answers (`import_column_answers`), Data health's
  re-check (a job) and which press runs setup (`setup_runs.runner`) (FIX-305). Pure caches of
  data that is the same everywhere are fine. **Who is signed in is kept for 30 seconds only because every
  server is told when it ends:** whatever ends a sign-in or changes a person's row calls `forget` in
  `server/auth/signInsEnded.js`, in its own transaction, and never clears a cache by hand. `forget` is over
  only when every listening server says it has heard, or after two seconds, when none can still hold the old answer. "Is it still
  running?" is asked of the row or the queue, never of a Set in memory. The two general per-request ceilings stay in memory on
  purpose and each replica takes `1/WEB_REPLICAS` of them. (SCALE-1)
- **Every model call is counted against the org's daily AI budget** in `aiClient.requireAi`
  (`AI_DAILY_CALLS_PER_ORG`, default 2,000; `server/org/aiBudget.js`, FIX-63). Past it the call is refused like AI off (`ai_budget`, 429),
  so the route's non-AI path answers. (SCALE-1)
- **When to add a web replica or a bigger worker is the Capacity card on /ops** (`server/perf/capacity.js`,
  one `capacity_samples` row per process every five minutes). Do the steps in `docs/needs-jonathan/SCALE-3.md`
  only when its sentence says so. Don't store a report in `OS.cached` to make it fast: in a busy org every
  write invalidates it and the worker recomputes it after each one (SCALE-3 measured it worse). (SCALE-3)
- **Measure scale with the load harness, never against prod.** `scripts/load/` seeds 200 orgs on a
  loopback cluster (`seed-many.js`), stands in for every provider (`standins.js`) and measures screens,
  jobs and imports (`measure.js`, `import-drive.js`); `npm run test:load` is the pass/fail. (SCALE-1)
- **An org-wide figure a screen shows on every visit is stored, and served only while nothing has
  changed.** Put `OS.cached(name, { perUser })` (orgSummary.js) after `requireAuth` on its route.
  Every write to a table with `org_id` (and to `orgs`) records an `org_changes` row from a statement
  trigger in the same transaction; a stored answer remembers the oldest open transaction when its
  computation began and is served only while no change for its org is at or above that mark, and
  only on the org calendar day it was computed for. So no door can leave it stale. The after-change
  step queues `orgSummaryRefresh`, and `orgSummaryCheck` compares every stored answer with a fresh
  computation nightly and logs `[org-summary] DIFFERENCE`. Do not store a route whose answer moves
  with the clock inside a day (`NOW()`, an expiry): it is not a function of the data. A table added
  to `UNWATCHED` must be one whose writes cannot move a figure; a GET that writes must write only
  when the value moved (`metric_snapshots`), or it invalidates its own answer. (SCALE-2)
- **A stored answer is written before it is sent, and never trusted below its org's floor.** Housekeeping
  deletes an org's `org_changes` rows only by raising `org_changes_floor` in the same statement; an
  answer marked below the floor is neither stored nor served, because a computation still running when
  the rows went could otherwise store a stale Home and have it served all day. Never delete
  `org_changes` rows any other way. (NIGHTLY-OFF, `tests/scale2-same-numbers.test.js` §5)
- **A screen's first reads are one request.** `prefetch(paths)` (client/src/api.js) asks
  `GET /home/bundle` for them and parks each answer where the component's own `apiFetch(path)`
  finds it; the bundle answers each path by running its route in-process (`inProcess.js`) as the
  same person, so the answers are the routes' own bytes. Only paths on `HOME_READS` are accepted.
  (SCALE-2)
- **A screen's numbers are one read, not one read per number.** Prod's database is a round trip
  of about 20 ms away, so 50 small queries is a second before any of them is slow. Batch a
  screen's figures into one statement (`figureSources.groupFigureValues` is the pattern) and
  send independent reads side by side with `Promise.all`. (FIX-21)
- **Read a whole set through `querySetwise` (db.js), not `query`.** Its pool has nested loops
  off, because an org added since the last ANALYZE is estimated at one row and a nested loop
  over 1,000 real rows took a group page from 20 ms to 35 s. Lookups by id stay on `query`. (FIX-21)
- **A write that happens once per person per thing has a rule, an index and a turn.** Name its
  uniqueness rule; a unique index says it (new ones go in `server/db/race1Indexes.js`: built
  CONCURRENTLY, skipped and logged if rows already break it); and the read-then-write runs under
  `withPersonLock(kind, orgId, id, fn)` (`server/shared/personLock.js`), with the INSERT yielding
  (`ON CONFLICT DO NOTHING`). A concurrent loser answers what a later press would (409, the
  existing row), never a 500. Every journey write for a person takes `journey:<org>:<donor>`.
  `tests/race1-concurrency.test.js` fires each one 10 times at once. (RACE-1)
- **An advisory-lock waiter never sits on a pool connection.** `withAdvisoryLock` asks with a
  150 ms lock_timeout and hands its connection back between tries; the pool is 10, and ten
  waiters inside `pg_advisory_lock` starved the holder (nine statement timeouts). (RACE-1)
- **A confirmed write is on every screen at once.** Every GET answers `Cache-Control: no-store`
  (`middleware/noStore.js`, above every router). A route that wants a public cache sets its own
  header. After each write the client follows the worker (`client/src/lib/catchUp.js` over
  `GET /changes/marks`) until the org's after-change work is done, and announces each table that
  moved. A figure the worker owns says "Updating…" while its answer is stale, never the old number
  as current. Reproduce a lag on a production-shaped boot: `NODE_ENV=production`, web with
  `WORKER=off`, `worker.js` started after the web is up, no `TEST_MODE`. A TEST_MODE Insights read
  waits for the build and hides it. (LAG-1)

## Gotchas
- **Use a regex route (`app.all(/^\/api\/v1.../)`) and the route inventory breaks**, because it
  splits string paths. Let the final 404 handler answer unknown paths. (BUILD-98 switch)
- **A variable filled inside `withTransaction` and read after it must be declared outside it.**
  Otherwise a ReferenceError returns a 500. (BUILD-98 switch)
- **A `//` inside a SQL template literal is SQL, and a backtick ends the literal.** Put comments
  above the `await run(` call or use `--`. Placeholders in `INSERT … SELECT ?,?` need casts.
  (BUILD-94, BUILD-99)
- **A server-side cache that keys on org identity must honour `SESSION_CACHE_TTL_MS=0`.** `orgTz`
  once served a deleted org's state to the next suite run. (BUILD-84)
- **`archiver` v8 exports a class (`new ZipArchive({...})`), not the old factory.** Set response
  headers only after every query succeeds, so that a DB error still returns a clean JSON 500.
  (BUILD-03)
- **Only `routes/migc.js` is split out.** Every other route lives in server.js (~38k lines), so
  grep there first. (MIGC)

## Where the code is
- `server.js` — the entry (SPLIT-2): it requires `server/boot/helpers-1…9.js` (server.js's functions: `orgOwns`,
  `checkWriteAccess`, `requireApiKey`, `recordGift` …) and then `server/boot/steps-1…4.js` (every other statement,
  middleware and route mounts, in the order server.js ran them). A module reads another's names through its own
  copy, which `server/boot/share.js` refreshes after each declaration and each later write: a new top-level `let`
  that a function reassigns needs ` __share({ name });` after the write, or other modules keep the old value.
  New code goes in the module it belongs to, not in server.js (capped by `split-shells`). Tests read the whole as
  `readSource("server.js")`, or the file's own text as `splitText("server.js")`.
- `db.js` — the one export list and `getDb`; the rest is under `server/db/` (SPLIT-2): `pool.js` (pg pool, SSL
  hardcoded, request limits), `query.js` (`query`, `run`, transactions, `withAdvisoryLock`), `schema.js` (`initSchema`,
  which runs `ddl/part1.js` … `part7.js` in order: order matters), `seed.js` (`seedData`, the backfills). A new
  database change is its own file in `changes/` (FIX-100). `changeRecord.js` decides what runs at a start,
  `baselineFiles.js` fingerprints the old script, `layout.js` fingerprints the layout itself.
- `auth.js` — `requireAuth`, `requireAdmin` (and the MFA setup-only session)
- `shared/` — pure ESM modules for client, server and suites (`shared/package.json` marks ESM)
- `assetStore.js` — asset put/prune/purge and the one `destroyAsset` seam; `scripts/ops/restore-asset.js`
- `stripeKeys.js` — the two independent Stripe clients (donation vs platform billing)
- `routes/migc.js` — the only split-out router (Mi Gulf Coast)
- `GET /org/export/full`, `GET /org/export/csv`, `GET /donors/export/csv` — the data-export family
- `tests/deploy-shape.test.js` — the artifact and ESM-marker check behind the `shared/` rules

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## Strategic pivot (2026-07-12) — READ THIS FIRST
Steward pivoted from a full 11-tab nonprofit ERP to a focused **retention/stewardship product** built around Donors + Grants + Communications.

- **What's hidden, not deleted**: Events, Volunteers, Board, Tasks, and Finance are commented out of the nav (`TABS`/`BOTTOM_TABS`/`MORE_TABS` in App.jsx — see "Active tabs" below for the exact current arrays). Their component files, backend routes, and database tables are all still fully intact and functional — this is a UI-visibility change only, deliberately reversible by uncommenting.
- **Analytics is dead, not paused (deleted 2026-07-16, BUILD-04 Strike 2)**: `Analytics.jsx` and the zero-caller `GET /analytics` route were deleted outright (along with the long-unrouted `TodayPage.jsx`). Analytics computed its 7 charts client-side from the shared `data` prop plus `/campaigns` + `/events` — both of those routes have other callers and remain. If analytics is ever wanted again it gets rebuilt against the retention product, not restored.
- **A donor-facing portal was explored and rejected.** A partner brief proposed a donor-facing "Lifetime Impact Dashboard" — donor login, giving tiers, badges, milestone displays. Rejected specifically because nonprofit-experienced feedback identified gamified donor-facing portals (tiers/badges/leaderboards visible to the donor) as damaging to donor trust, not building it. This is why donor login, tiers, and badges were deliberately avoided in what got built instead — see below.
- **What got built in its place**: a staff-facing retention/stewardship engine. The system notices patterns in donor data (giving milestones, anniversaries, contact gaps) and drafts or suggests — a human always reviews and sends. Nothing donor-facing was built; there is no donor login.
- **AI works invisibly, not as a branded feature.** The general-purpose "Ask AI" chatbot (a floating assistant you could ask anything) was **removed entirely** — not hidden, actually deleted (`AIChat`, formerly exported from Dashboard.jsx — see "Component files" below) — because a visible, brandable "AI feature" cuts against the product's actual value: staff shouldn't need to think about *which* moments are AI-touched, they should just see a good suggestion at the right time. Every specific AI-powered action (milestone drafting, LOI drafting, forecast, wealth scoring, etc.) still works exactly as before — only the standalone chat surface is gone. See "Key patterns" for the current de-branded label conventions (`AIBtn`'s default label is "Suggest", not "AI Assist"; `AIPanel`'s badge reads "Suggested", not "AI Intelligence").

## Stack
- Frontend: React 18 + Vite → deployed on Vercel
- Backend: Node + Express → deployed on Railway (the app, the worker and the uploaded-file bucket)
- Database: Supabase PostgreSQL in production (US East, through Supabase's connection pooler); staging's database is
  Railway's own Postgres. HONEST-10 read this from the deploy config (the database host name only) on 8 Dec 2026, and
  the Terms, the Privacy policy and `shared/subprocessors.js` say the same: Supabase holds the database, Railway runs the app.
- Auth: JWT written directly to localStorage (npe_token, npe_user, npe_org)
- AI: Anthropic SDK (claude-sonnet-4-6) — used for specific, narrow tasks throughout the app; there is no general-purpose chat interface (see "Strategic pivot" above)
- Email: Resend HTTP API (noreply@stewardapp.dev)
- Payments: Stripe Connect Express

## Live URLs
- Frontend: https://client-five-tau-13.vercel.app (also stewardapp.dev via Vercel nameservers)
- Backend: https://nonprofit-erp-production.up.railway.app
- GitHub: github.com/jonnycodes420/nonprofit-erp
- **The demo (FIX-1, 27 Sep 2026): Harborlight Youth Collective, director@harborlight.demo, `org_b72demo`, seeded by `scripts/ci/seed-demo.js` (drops and recreates only that org; CI and run-all seed it before the battery, so tests/demo-shape never skips). No suite may name it (tests/fix1-walk.test.js §11).** Its teardown (FIX-23) reads every table and key from pg_catalog, deletes children first in one transaction with the org row locked, and refuses by naming the table and constraint; a table that points at orgs or an org-scoped table without an `org_id` fails `tests/script-guards.test.js`. The older CREO login: admin@creoarts.org (org_creo — staff-side org name is **"CREO Arts (Demo)"** since 2026-08-12; donor-facing surfaces read `portal_settings.display_name` = "CREO Arts" and are unaffected)
- **org_creo is DEMO-ONLY and carries FABRICATED legal/tax identity** (invented legal name "CREO Arts Collective, Inc.", an invented NYC receipt address, invented ED signature "Maya Reyes" — set 2026-08-12 so demo receipts could be issued). **When the real CREO Arts onboards, it starts as a FRESH org record — NEVER by converting/renaming org_creo** — the fabricated identity must never appear on a real organization's receipts, and org_creo's donors/gifts/receipts are demo fiction end to end. DEMO-TIDY-1: the only writer of org_creo is `scripts/ops/demo-tidy.js`, run by Jonathan, and for its one demo sign-in `scripts/ops/demo-logins.js` (FIX-250), run on his yes. It refuses any org whose `org_kind` isn't demo. It swaps the placeholder EIN for a made-up one off the placeholder list, and the signer for the org's director user.
- Demo DONOR (portal): xjca2006+demo@gmail.com = Renee Castillo (`dseed_03`, $2,500 lifetime, quiet mid-level) in org_creo — request a magic link at https://www.stewardapp.dev/portal/creo-arts-creo (set up 2026-08-11; proof shots in docs/demo-donor-2026-08-11/)

## Required Environment Variables
### Backend (Railway)
- `ANTHROPIC_API_KEY` — claude-sonnet-4-6
- `DATABASE_URL` — the Postgres connection string (Supabase's pooler in production). The old `SUPABASE_URL` / `SUPABASE_KEY` client is gone: `db.js` talks to Postgres through `pg` (`server/db/pool.js`).
- `JWT_SECRET` — JWT signing secret
- `RESEND_API_KEY` — Resend API key for email campaigns
- `STRIPE_SECRET_KEY` — Stripe secret key used for **DONATION processing** (connected-account charges + `/stripe/webhook`). In production this is a **LIVE** key.
- `STRIPE_BILLING_SECRET_KEY` — optional; Stripe secret key used for **PLATFORM subscription billing** only (`create-checkout`/`create-portal`, the platform Stripe customer, `/billing/webhook`). **Falls back to `STRIPE_SECRET_KEY` when unset** (so production needs no new var). Set this to a **test** key (`sk_test_…`) to run billing in Stripe test mode while donations stay on the live `STRIPE_SECRET_KEY` — the two Stripe clients (`stripe` vs `billingStripe`) are independent and never cross-wired (resolver: `stripeKeys.js`). Provision test prices + the test billing webhook together with the same test key.
- `STRIPE_WEBHOOK_SECRET` — Stripe webhook signing secret (Connect/donation events at /stripe/webhook)
- `STRIPE_BILLING_WEBHOOK_SECRET` — Stripe webhook signing secret for /billing/webhook (platform subscription events; can reuse STRIPE_WEBHOOK_SECRET if same endpoint)
- `FOUNDER_EMAIL` — from address for onboarding email sequence (e.g. jonathan@stewardapp.dev); must be a verified Resend sender
- `OPS_APPROVER_EMAIL` — optional; the sign-in email of the one account that may Approve or Decline on /ops › Invariant changes. Falls back to `FOUNDER_EMAIL` when unset. Never written in the repo
- `STRIPE_PRICE_CORE` — Stripe Price ID for the **$249/mo** Core plan (BUILD-90 prices; BUILD-24 shipped a lower set)
- `STRIPE_PRICE_TEAM` — Stripe Price ID for the **$499/mo** Team plan
- `STRIPE_PRICE_FOUNDING` — Stripe Price ID for the **$199/mo** founding-partner price (Core tier; super-admin-assigned, and one of the three a close link may sell). Provision all three with `archive/scripts/create-billing-products.js` (test mode first). **`closeLink.js`'s `CLOSE_PLANS` is the source of truth for the amounts** and `tests/one-date.test.js` checks the provisioning script, the MRR table and the pricing page against it. **A close link REFUSES to mint a Checkout session for a plan with no price id set** — that is deliberate: a link that cannot charge is better than one that silently charges the wrong amount
- `STRIPE_BILLING_API_BASE` — **LOCAL-TEST SEAM ONLY** (BUILD-90), the platform-billing twin of `STRIPE_API_BASE`: when set, `billingStripe` talks to a local mock so the close-link path is drivable with no credentials and no network. Never set in production
- `STRIPE_PRICE_SEED`/`STRIPE_PRICE_GROWTH`/`STRIPE_PRICE_IMPACT` — LEGACY $99/$249/$499 Seed/Growth/Impact price IDs. Superseded by Core/Team (BUILD-24) but still recognized by `create-checkout` so a pre-cutover org can reactivate on its old price; safe to leave unset once no org is on them
- `FRONTEND_URL` — used in invite links and Stripe redirects
- `SENTRY_DSN` — backend error reporting; also gates `Sentry.setupExpressErrorHandler` and the process-level `uncaughtException`/`unhandledRejection` handlers (see Error monitoring below) — unset means none of that runs, not a hard failure
- `STEWARD_CREDENTIAL_KEY` — **required before any organisation can connect a giving source** (BUILD-89S 89a). At least 32 characters (`openssl rand -base64 32`); seals provider API keys at rest with AES-256-GCM bound to the org id. **There is no fallback and no plaintext path**: unset, `seal()` throws, the connect route answers 503 and nothing is written, so the feature is unavailable rather than insecure. `GET /giving-sources/providers` reports `credentialsReady`. **Rotating it orphans every stored credential** — every source must be disconnected and connected again (no re-seal path yet; `BLOCKED-build89a.md`).
- `RECOVERY_SECRET` — optional; signs the donor card-update link token (see "Recurring gift recovery"). Falls back to `JWT_SECRET` if unset — not a hard requirement to add, just lets that token family be rotated independently later

- `HUBSPOT_PRIVATE_APP_TOKEN` — optional; a HubSpot private app token with deal read and write (CLOSE-1). Set, the worker reads deals in the stage "Send close link" every three minutes and mints their close links (`server/billing/hubspotClose.js`). Unset, nothing is read. `HUBSPOT_API_BASE` is the test stand-in seam (tests/shard.sh points it at the calendar mock's port under `/hubspot`); never set it on Railway.
- `DB_WALLS` — optional. `off` stops the watch on statements that name no organization (FIX-99); unset, it runs.

### Frontend (Vercel / client/vercel.json)
- `VITE_API_URL` — Railway backend URL
- `VITE_SENTRY_DSN` — client error reporting (build-time; baked into the bundle, not a runtime secret)
- `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` — build-time only, used by `@sentry/vite-plugin` to upload source maps during `vite build` so production stack traces resolve to real file/line instead of minified output; the plugin no-ops (via `disable: !process.env.SENTRY_AUTH_TOKEN`) when `SENTRY_AUTH_TOKEN` isn't set, so local/preview builds without the secret still succeed. `SENTRY_AUTH_TOKEN` is a Sentry **org auth token** (from sentry.io → org settings → Auth Tokens), not the DSN — treat it like any other build secret (Vercel project env var, not committed)

## Error monitoring
- Backend: `Sentry.init()` gated on `SENTRY_DSN` (server.js top). `Sentry.setupExpressErrorHandler(app)` catches errors that flow through Express's request/response cycle. `process.on("uncaughtException")` and `process.on("unhandledRejection")` (registered immediately after `Sentry.init()`, before any other require) are the backstop for everything Express never sees — background jobs (`syncAllGmail`, `processSequences`, `checkTrialExpiry`, etc.), truly synchronous throws, or a rejected promise nobody `.catch()`ed. `uncaughtException` reports to Sentry then exits (`Sentry.close()` → `process.exit(1)`) since Node's own guidance is not to keep serving requests after one — Railway restarts the process clean. `unhandledRejection` reports and deliberately does NOT exit, since in this codebase it's overwhelmingly a rejected promise inside a fire-and-forget background job (most of which already have their own local `.catch(console.error)`); killing the whole API over one of those would be worse than the bug itself.
- Client: `Sentry.init()` gated on `VITE_SENTRY_DSN` (main.jsx top), with `browserTracingIntegration()`. Source maps: `vite.config.js` sets `build.sourcemap: !!process.env.SENTRY_AUTH_TOKEN` (not unconditionally `true` — a build with no token generates no maps at all, so there's never a window where maps sit in `dist` unuploaded-and-unstripped) and runs `@sentry/vite-plugin`'s `sentryVitePlugin(...)`, which uploads maps to Sentry at build time then deletes them from the `dist` output (`sourcemaps.filesToDeleteAfterUpload`) regardless of whether the upload itself succeeded — production never publicly serves raw source maps either way.
- **Production status (verified 2026-07-16, BUILD-04 Strike 4)**: **Backend IS live** — `GET /health` now reports `sentry: true/false` (non-secret boolean; Railway returned `true`), and `POST /admin/debug/sentry-test?mode=route|rejection` (requireAuth + requireAdmin) fires one deliberate error down the Express-error-handler or `unhandledRejection` path respectively — both paths exercised against production (route → 500, rejection → 200 with the process staying up, as designed). Event *arrival in the Sentry dashboard* still needs a human check — no Sentry credentials in the dev environment. **Client is NOT live** — the deployed Vercel bundle contains no DSN string and no `_sentryDebugId` markers, meaning `VITE_SENTRY_DSN` and `SENTRY_AUTH_TOKEN` are both missing from Vercel's build env; browser errors currently report nowhere and prod stack traces would be minified. Fix: add both in Vercel project env vars (plus `SENTRY_ORG`/`SENTRY_PROJECT`) and redeploy.

## Uptime monitoring (decision — external ping, no code)
Decided 2026-07-16 (BUILD-04 Strike 4): use a free external ping service rather than building anything — Sentry catches errors *inside* a running process; only an outside observer catches "Railway/Vercel is down entirely."
- **What to monitor**: `GET https://nonprofit-erp-production.up.railway.app/health` (expect 200 + `"status":"ok"` — also carries `db` and `sentry` booleans) and `https://www.stewardapp.dev/give/creo-arts-creo` (frontend + the revenue-critical public donate path — slug verified live 2026-07-16; use the `www.` host, the apex 307s to it).
- **Setup (user click-through, ~5 min)**: create a free UptimeRobot (50 monitors, 5-min interval) or Better Stack (10 monitors) account → add the two HTTP(S) monitors above → set keyword check `"status":"ok"` on the health monitor → alert contact = founder email (jonathan@stewardapp.dev). Not automatable from this environment (needs an account signup).

## Project structure
- /client/src/App.jsx — AppShell + TABS + App, imports from components/. **Desktop shell is a fixed 220px left sidebar (2026-07-17 restructure)**: dark green `#0f1a12`, wordmark at top (no icon-in-square logo — icon lives on the favicon only), main nav items with icons, Settings pinned at bottom; active item = gold left accent on `bgElevated`. **Sidebar is pure nav as of BUILD-08 (2026-07-17)** — the user chip/sign-out moved to the global top bar (below). Content lives in an `.app-main` column (`marginLeft:220` + `marginTop:52`). **Global top bar — full-width (BUILD-10, 2026-07-17)**: slim 52px `.app-topbar` (`components/TopBar.jsx`) spanning the FULL viewport width (`position:fixed`, top:0/left:0/right:0, `zIndex:250`) ABOVE the sidebar — which now starts at `top:52` (`height:calc(100vh−52px)` via top:52/bottom:0) and is pure nav (Settings pinned bottom). Ink `#0f1a12`, hairline `bgElevated` bottom border. Left→right: the **Steward wordmark** (moved out of the sidebar into the bar's left edge — a 220px-wide button sitting over the rail zone with the same 20px inset, links to Home via `onNavigate("dashboard")`), global search (cap ~560px via `flex:"0 1 560px"`, "Search donors, grants… ⌘K"), spacer, "?" help menu, user chip/sign-out. ⌘K/Ctrl+K focuses the search from anywhere via a window keydown listener; **it now works everywhere including over the z-200 full-screen takeovers** — the bar (z 250) sits above them so nothing occludes it, and the old `elementFromPoint` no-op guard was removed (only the hidden-on-mobile width/height check remains). The two takeovers (DonorProfile/GrantProfile) carry a `.fullscreen-takeover` class and render at `top:52` on desktop (below the bar, back button fully visible); a `.fullscreen-takeover{top:0!important}` rule in GlobalStyles' 768px block keeps them full-screen on mobile. Verify **no double top-offset** — the bar is `fixed` (out of flow), so `.app-main`'s single `marginTop:52` is the only offset. V1 search scope: donors (name/email via `GET /donors?search=&limit=5`), grants (funder/program via `GET /grants?search=&limit=5` — params added for this, no-param behavior unchanged), plus static quick-nav actions ("Reports", "Settings → Tax Receipts"); 220ms debounce, org-scoped server queries only, grouped dropdown (Donors/Grants/Go to) with arrow-key/Enter navigation; results deep-link through `navigateTo` (donor → `selectDonorId`, grant → `grantId`). Right side: "?" help menu (mailto jonathan@stewardapp.dev — no docs site exists yet) + user chip/sign-out. The dark-bar input needs its own gold focus rule (`.topbar-search:focus` in GlobalStyles) because the global `input:focus` rule is `!important` green-on-cream. **navNonce remount pattern**: Donors/Grants/Communications/Settings consume their `initial*` intent props on mount only, so `navigateTo` bumps a `navNonce` — used as those components' React key — whenever it carries an intent; this makes same-tab deep-links work (e.g. searching a grant while already on Grants). Plain nav (no opts) never remounts. The old sticky header still exists but is **mobile-only** (`display:none` inline; GlobalStyles' 768px block restores it with `!important`) — mobile ≤768px is deliberately unchanged: sidebar + top bar hidden (`.app-topbar{display:none!important}`), bottom bar + More drawer exactly as before, no ⌘K. Sidebar buttons route through `navigateTo` so cross-tab intents (comms/donors/grants/settings) clear on manual nav. No "Ask AI" button (removed, see Strategic pivot). **Per-tab width strategy (BUILD-06 Phase E, 2026-07-17)**: the `app-content` wrapper gives Home a centered ~1200px column (reading page) while every workspace tab (Donors/Grants/Communications/Reports/Settings + hidden legacy tabs) is fluid full-width with 32px side padding; the shell background matches the tab (`T.bgDeep` on Home so Dashboard's `dash-bleed` never leaves lighter gutters, `T.bg` elsewhere). Mobile is exempt — GlobalStyles' 768px `!important` rules override the inline widths. Grants Kanban columns are `flex:"1 1 260px"` (grow to fill wide screens). (The Donor Kanban / My Pipeline board this note once also covered was retired in BUILD-19 — the Pipeline tab is now the one board.)
- **⌘K search now (SEARCH-2, 2026-10-06; the "V1 search scope" above is history):** one route, `GET /search?q=` (`routes/search.js`), every kind of record in ONE SQL statement (each kind a `json_agg` sub-select, so one round trip however many kinds). `searchTerms.js` reads "$500", "Oct 3" and "<name> gift" first. Results are three to a group with "See all" (`&kinds=`). Records that live on a person open on their own row via the profile anchors `#gift-`, `#pledge-`, `#plan-`, `#item-` and `#gifts`; a calendar meeting opens `?day=`, an import `?import=`. A new kind joins `reads` in the route and `SEARCH_KINDS` in TopBar.jsx, and must join the donor with `deleted_at IS NULL` if it hangs off a person. Coordinators are refused the route.
- **Section-level nav is horizontal top tabs everywhere (2026-07-17)**: `SectionTabs` in shared.jsx (underline tabs, gold active indicator, optional icon/badge, scrolls horizontally when it doesn't fit — no media query needed) renders Communications' six subtabs (`.comm-tabbar`), Reports' six-report picker (`.reports-tabbar`, with the active report's question as a subtitle line below), and Settings' eight section groups (`.settings-tabbar`). Settings sections are deep-linkable: `navigateTo("settings",{section:id})` → `settingsIntent` → Settings' `initialSection` prop (ids: org/team/integrations/giving/customization/receipts/data/account); Communications' CAN-SPAM prompt uses this to land directly on `receipts`.
- scripts/ops/screenshot-matrix.js — committed layout verification: 390/768/1440/1920/2560 × all-tab screenshots (home, donors-directory, donors-kanban, grants, communications, reports, **finance** — added BUILD-10, the owed BUILD-09 mobile check — settings), shell assertions (sidebar + top bar vs bottom-bar visibility, no horizontal page scroll), and deep-link smoke checks (Communications tabs, LYBUNT row → donor profile, Settings receipts tab). Playwright is deliberately NOT a project dep — install it in a scratch dir and pass `PLAYWRIGHT_DIR`; run against a local `vite preview` won't work with the prod API (CORS allowlist), so point `BASE` at the deployed frontend. Latest run: docs/layout-matrix-2026-07-17-fullwidth/ (14 passed / 0 failed / 1 data-dependent skip, against prod, BUILD-10 full-width bar, incl. mobile+desktop Finance).
- scripts/ops/topbar-verify.js — committed functional verification for the global top bar (same env conventions as screenshot-matrix.js): ⌘K focus from three tabs, donor search → correct profile, grant search cross-tab AND same-tab (the navNonce case), quick-nav to Reports + Settings→Tax Receipts, help menu. **BUILD-10 geometry assertions**: exactly one bar + `position:fixed`, bar 52px tall spanning the full viewport (x=0, width≥vw), wordmark in the bar not the sidebar, sidebar starts at y=52, content single 52px offset (no double-offset), full-screen takeover renders below the bar (y≈52) with the bar still visible, ⌘K focuses search even while a takeover is open. Latest run: 23/23 against prod (2026-07-17, BUILD-10).
- /client/src/main.jsx — router, auth context, route guards — ALL ROUTING LIVES HERE ONLY. `/today` still redirects to `/dashboard` (kept for bookmarks) — `TodayPage.jsx` itself was deleted 2026-07-16 (BUILD-04 Strike 2). **Route-split as of BUILD-07 (2026-07-17)**: every route except Landing is `React.lazy` behind one Suspense fallback (cream + spinner) — visiting `/` loads a 201KB entry chunk instead of the whole ~1.5MB app; App/Donors/Admin/etc. fetch when their routes mount. Landing stays an eager import deliberately.
- **scripts/landing-capture.js (removed by ARCH-1) — DELETED (BUILD-12).** The raster capture pipeline (and its `lp-*.webp` assets + `docs/landing-capture-manifest.json`) is retired: landing product shots are now LIVE DOM/SVG, not screenshots (see Landing.jsx bullet). Do NOT reintroduce a raster capture step for these — vector text is crisp by construction, and three raster "fixes" (BUILD-08 → BUILD-10 Part 2 → BUILD-11) proved a downscaled bitmap of antialiased UI text can't be made crisp at every DPR.
- scripts/landing-crispness-prod.js (removed by ARCH-1) — committed crispness gate (BUILD-12), **runs against the DEPLOYED page, not committed files** (the whole BUILD-12 lesson: the old check passed 12/12 twice against the WebP files while retina still looked blurry — it measured the wrong bytes). Loads prod at **DPR 2 and 3** and, per product visual (hero goal + retention, queue, receipt, recovery email, import, climb, calculator — keyed to stable class hooks `.lp-goalcard`/`.lp-retcard`/`.lp-qcard`/`.lp-receipt`/`.lp-email`/`.lp-import`/`.lp-climb`/`.lp-calc-card`): asserts it is present and is **live DOM, not a raster `<img>`**, and that there is **zero** `/lp-` product `<img>` anywhere (any such img is a regression to the blur). Keeps a raster-fallback branch (if a product img ever survives: fetched `currentSrc` bytes must decode to `naturalWidth ≥ rendered×DPR` and be a lossless/high-quality type — the check the old script should have done against served bytes). Saves DPR-3 crops of hero/receipt/queue to `OUT` for the human eyeball gate. Same PLAYWRIGHT_DIR/BASE conventions. Latest run: **34/34 against PROD** (https://www.stewardapp.dev, post-deploy) — committed DPR-3 prod crops in docs/landing-crispness-2026-07-18/ are visibly sharp (the human gate). Also 34/34 on local preview (docs/landing-crispness-local/).
- scripts/landing-image-verify.js (removed by ARCH-1) — **DOM-aware rewrite (BUILD-12).** Its old premise (every product `<img>` supplied ≥N× raw pixels) is obsolete now that the shots are DOM. It now asserts, at DPR 2 and 3, that every product visual is present **as DOM** (not a raster `<img>`) and that there is no `/lp-` product image. The richer byte-level/crop-saving check is `landing-crispness-prod.js` above. Latest run: 18/18 (local preview of the BUILD-12 build).
- scripts/landing-funnel-verify.js (removed by ARCH-1) — committed honesty-gate + funnel check (BUILD-11 Build B). Asserts: the funnel sections render **in order** (hero → wedge calculator → problem → 3 product moments → how-it-works → money strip → candor → founder → close), the interactive recurring-loss **calculator computes correctly** for multiple slider inputs (`monthly × 12 × 0.24`, read from `.lp-calc-loss`) and states its assumption, **no fabricated social proof** (grep guard: no "trusted by"/"as seen in"/star ratings/invented user counts/testimonial-quote-with-attribution/logo-bar images — deliberately NOT a bare `/testimonial/` since the candor section honestly says it won't "sell you a testimonial"), and every CTA links live (Start free → /signup, real footer links). `innerText` is compared **case-insensitively** because CSS `text-transform:uppercase` on the eyebrows changes what `innerText` returns. Same PLAYWRIGHT_DIR/BASE conventions as the other landing scripts. Latest run: **24/24** against a local `vite preview` of the BUILD-12 landing (honesty gates still hold after the DOM-shot rework).
- **Landing honesty gates (BUILD-11 Build B — MUST hold at every push):** no fabricated logos/testimonials/star-ratings/user-counts/"$X raised"; no advertised feature that isn't live in-product; the product visuals faithfully reflect the real product (as of BUILD-12 they are DOM renders of the real components with clearly-sample-labeled values — not photos, but they must still not misrepresent what ships); the interactive calculator uses honest math with a visible assumption. These are enforced by `landing-funnel-verify.js`. A future session must NOT "add social proof" by faking it — Steward is pre-pilot and the whole brand is that it won't invent traction. Note Supabase backups still don't exist (don't claim them).
- **Landing product shots are DOM/SVG, NOT raster (BUILD-12 — MUST NOT be reverted):** the hero (goal + retention card), the queue, the receipt, the recovery email, and the three how-it-works shots are live HTML/CSS renders of the real components (Landing.jsx's `HeroShot`/`QueueShot`/`ReceiptShot`/`ImportShot`/`ClimbShot` + the pre-existing `.lp-email`), built to match the crisp `RecoveryCalculator` card. Reason: this is a Vite **static** app (no Vercel/Next image optimizer), so prod serves committed bytes verbatim — the retina blur was never CDN re-encoding, it was raster-of-text softness, and only vector text is crisp at every DPR. Crispness is now verified against **prod-served bytes** by `landing-crispness-prod.js`, not against committed files. Do NOT "optimize" these back into `<img>` screenshots; if a value needs updating, edit the component markup (keep values real or clearly sample-labeled).
- /client/src/pages/Landing.jsx — public landing page. **REBUILT WHOLESALE IN BUILD-73 Part 4 (2026-08-31, branch `landing-rebuild`) — everything in the BUILD-07→29 register below is HISTORY, not current behavior.** The page is now: Nav · Hero with the **donor dot field** · Source strip · **Built for orgs like yours** (kept, Jonathan's explicit mid-build instruction) · One year, the same file · Every dot is a person · What it does · Who built this · Closing CTA · Footer. **GONE:** the photo hero + `hero-choir-*` assets and their preload, the `.lp-reveal`/IntersectionObserver machinery, the recovery calculator, the `.lp-frame` browser chrome, the DOM product shots (`HeroShot`/`QueueShot`/`ReceiptShot`/`ImportShot`/`ClimbShot`), and the "Here is what Steward doesn't do" candor section (deleted on Jonathan's explicit instruction, overriding the brief that said keep it verbatim). The founder bio was rewritten to lead with the reader ("You didn't take this job to chase money.") — mission over fundraising, the dad as the reason the product knows what it knows. **THE DOT FIELD is the one piece with machinery: `client/src/lib/donorField.js`** — 199 donors, a HARD-CODED 74-index drift set (never a shuffle: a reshuffling field looks broken, breaks hydration, and makes the year section's claim false), whose **ORDER is load-bearing** — June's 31 are literally the FIRST 31 of December's 74, so the progression NESTS by construction. ONE `<DonorField>` component, four renders (74 hero @20px/12px; 0/31/74 @11px/7px). **Reduced motion is non-negotiable**: the entrance wave + breathing live entirely inside `@media (prefers-reduced-motion: no-preference)` and the base `.df-dot` carries NO opacity of its own — an `opacity:0` base outside that query means an INVISIBLE hero for anyone with the setting on. Only opacity/transform animate (199 elements). **NO PRICING ANYWHERE** — no plan, tier or founding rate; the `/pricing` route still exists but its nav + footer links are gone; every path ends at Start free (`/signup`) or Talk to the founder (the Calendly modal). **The placeholder machinery is GONE (FIX, 2026-09-12)** — `PLACEHOLDERS` + the dashed-outline `Placeholder` component existed to make an unfilled value obvious on a public page, and the last blank it flagged (the © line's legal entity) was filled when Steward Software LLC was registered in Kentucky. The footer now reads `copyrightLine()` from **`shared/legalEntity.js`, the ONE module that holds the entity name, the state and the address** (Terms and Privacy read it too, to define the party each document had left undefined), and the year is COMPUTED. The two landing gates were INVERTED — they used to require the placeholder be VISIBLE and now require the registered name plus the absence of any bracketed placeholder. **`tests/legal-entity.test.js` is the replacement guard and it is repo-wide**: no bracketed placeholder in source (asserted as a FAMILY — the brief's literal `\[[A-Z][A-Z _]+\]` matches `[SCHEMA_HASH]` and every `[ORG]` param array, so it is a multi-word rule plus a vocabulary rule), no second copy of the entity name anywhere, and — **the rule that stays forever — no tax-ID-shaped string outside an enumerated allowlist of eleven synthetic demo EINs. The legal name is public; the EIN is not, and is nowhere in this repo.** A gift receipt names the CHARITY and is asserted NOT to name Steward Software LLC (`audit/FIX-legal-entity-FINDINGS.md` §BLOCKED-1 — Part 2's fourth assertion, as briefed, would have put the vendor on a §170 receipt issued by a nonprofit). **"Fundraising Effectiveness Project, full-year 2025" is load-bearing copy** — FEP rebased in Q1 2026 and now headlines a QUARTERLY figure. Breakpoints 1080/640/400 (1080 chosen by where the 50px serif headlines wrap badly, not a round number); no horizontal scroll 320→1920; tap targets ≥44px. Guards: **`tests/donor-field.test.js` (31)** the pure nesting/determinism properties, **`tests/landing-field.test.js` (37)** the same read back from computed colours in a real browser + reduced motion + no-price/no-outcome-claim + wiring + responsive, and **`tests/landing-reveal.test.js` (7)** rewritten to pin the permanent rule (content visibility must never depend on an animation succeeding) rather than the retired `.lp-reveal`. Captures `docs/landing/`. **The five old prod scripts (`landing-{funnel,hero,crispness-prod,image,motion}-verify.js`) are RETIRED and consolidated into ONE — `scripts/ops/landing-prod-verify.js` (30 assertions, PROD_READONLY).** It carries forward every gate that was worth keeping and was scattered across them: no fabricated social proof / no logo bar, the FEP attribution incl. "full-year 2025", **no competitor cited as the authority** (Bloomerang republishes FEP's number), no "keep 100%" overclaim, CLS ≤ 0.02 on a full mobile scroll + no auto-popup (both were buried in motion-verify), and **measured** text contrast (buried in hero-verify) — plus the rebuilt page's own rules: NO PRICING (the *inverse* of what funnel-verify demanded — it used to REQUIRE a "$149" signal and a body `/pricing` link), no outcome-claim language, the four dot fields nesting, visible placeholders, and reduced-motion visibility. **What did NOT survive, deliberately: the raster-vs-DOM product-shot policing** (crispness/image) — the rebuilt page has no product screenshots, so the subject is gone, not unwatched; **if a raster product shot is ever reintroduced, that guard comes back with it.** NB the hero lede measures **4.53:1** on cream — clears AA by 0.03, copied exactly from the reference per the brief; darken that grey a step if it ever reads too light. Full detail: `audit/BUILD-73-FINDINGS.md` Part 4. — HISTORICAL REGISTER BELOW (superseded): **BUILD-29 (2026-07-30): hero clarity + premium restraint + section order (finishes the landing).** Four changes on top of BUILD-28: **(1) Hero product card.** A single DOM/vector card (`HeroFloatCard` → `.lp-hero-card`, the BUILD-12 goal-thermometer language — label, 22%, gold→terra fill bar, "$5,501 of $25,000") is floated over the empty lower-right of the hero photo with real elevation (shadow + border), so a first-time visitor reads "software FOR nonprofits," not "an arts org." It stays DOM (crispness guards apply), is a signal not a demo (one card), and is **shown only ≥1140px** (positioned to clear the upper-left copy at every width) and **hidden ≤1139px / mobile** so it never crowds the type. The hero **eyebrow is now orientation, not poetry**: "Donor CRM for small nonprofits" (was "For the people who keep the giving going"). Subhead `maxWidth` trimmed to 496 + scrim bumped to `rgba(...,0.60)` so every line stays inside the dark area (AA over the real image, verified at 1280 & 390). **(2) Premium scroll reveals.** `.lp-reveal` sections fade + rise ~16px (`.38s ease-out`) once as they enter view via ONE `IntersectionObserver` (`is-visible`); **opacity/transform only → zero CLS**. `prefers-reduced-motion` (or no IO) reveals everything immediately — the no-motion path is non-negotiable and CSS-`!important`-enforced. **No parallax** (deliberately skipped — restraint > gimmick, protects LCP). **NO auto popups/modals/interstitials on the landing, ever** — capture is via the CTAs + the founding-partner section only (the Calendly scheduler is user-initiated by "Talk to the founder," not an interruption). Section padding widened to `116px`. **(3) Section order — the founder letter now PRECEDES the founding-partner ASK** (the letter earns the ask). The ask moved out of the candor "Where Steward is today" section into its own section AFTER the founder letter ("Founding partners / Be one of the first five." → the ask → a quiet **pricing signal** "From **$149/month** · keep 100% of every gift · See pricing" linking `/pricing` → an understated "Write to me →" QuietBtn). Order: … product-proof → how-it-works → money strip → candor → **founder letter → founding-partner CTA** → close → footer. **(4) The landing has NO mid-page image band** (FIX 2026-07-30, carried from the prior pass): the full-bleed studio-atmosphere band (`.lp-band-img` + `band-studio-*.webp`, Earl Wilcox) was removed — a tight macro read as *texture*, not a place — assets + the `band-studio` prepare-images job deleted (ASSETS.md records the retirement); if a mid-page breath ever returns, use a wide art-studio ROOM shot at ~half height, NOT a macro. New/updated guards: `landing-hero-verify.js` (+card present/DOM/no-collision-at-1280&1024/mobile-dropped) **24/24**, `landing-funnel-verify.js` (+founder-before-ask, pricing present+linked, no band) **30/30**, `landing-motion-verify.js` (reveals fire once, reduced-motion no-op, CLS≤0.02, no auto-overlay) **8/8**; crispness 34/34, image 18/18, brand-glyph/palette/no-emoji green. CLS **0**. Lighthouse ≥93 re-confirmed on prod after deploy (local `vite preview` under-reports; the change removes an image and adds no network assets, so the BUILD-28 prod 94–99 baseline holds). DSF3 screenshots: `docs/build29-2026-07-30/`. — **BUILD-28 (2026-07-30): the landing is now IMAGE-FORWARD / NONPROFIT-NATIVE — the page's top third is photography + words, the DOM product shots are demoted to PROOF below the calculator.** Structure: full-bleed **photo hero** (`.lp-hero-photo`: a responsive WebP `<img.lp-hero-img>` + a **flat rgba scrim** `.lp-hero-scrim` — never a gradient, gradients stay banned — with the eyebrow/headline/subhead/gold-CTAs over the dark quiet upper-left, plus the BUILD-29 `.lp-hero-card`) → **"Built for orgs like yours" verticals band** (`.lp-vert-grid`, 3 cream cards: Arts & culture / Rescue & relief / Faith & community, serif titles) → calculator → **product-proof** section (`.lp-proof`, the relocated `.lp-frame` browser-chrome home screen — still the BUILD-12 live DOM `HeroShot`, do NOT rasterize) → moments → how-it-works → founder → founding-partner CTA → close. **The photography is ILLUSTRATIVE arts/community work, NOT a Steward customer — `aria-hidden`, never captioned as one** (honest-imagery rule). **Rights: all shipped photos are free-tier Unsplash, recorded in `client/public/ASSETS.md` (source + license per image); never a watermarked Unsplash+ comp or an editorial-only file.** All three verticals cards (Arts / Rescue / Faith) carry free-tier Unsplash photos; the graceful on-palette fallback (cream panel + gold rule) remains in code for any future `img: null` slot but is currently unused. **Hero performance (the hero photo is the LCP element):** responsive `srcset`/`sizes=100vw` WebP (`hero-choir-{960,1280,1920,2560}.webp`, mobile LCP 65–98KB), `fetchpriority="high"`, and a **route-scoped preload** in `client/index.html` (an inline `if (location.pathname==="/")` guard injects the hero preload ONLY on `/`, so app/auth routes that share the static shell never fetch it and the BUILD-07 route-split payload win holds). **Lighthouse mobile floor ≥ 93; CLS ≤ 0.02.** Measured on prod (2026-07-30): mobile perf **94–99**, **LCP 1.9–2.7s** (element = the preloaded `hero-choir-1280.webp`, up from BUILD-12's 1.6s DOM-text LCP), **CLS 0**, TBT ≤40ms. **CLS/perf lesson — do NOT regress the font loading:** the brand fonts must load **`display=optional`** AND **non-render-blocking** (JS-injected `<link>` in the Landing render + preconnects in `index.html`). `display=swap` reflows the hero headline when the serif arrives (CLS ~0.03, over the gate); moving the font stylesheet into a render-blocking `<head>` `<link rel=stylesheet>` spikes FCP (~1.6s→2.9s) and drops perf to ~82. Both were measured and rejected. Swapping the hero is a ONE-LINE change: `HERO_SRC` in Landing.jsx + the matching `href`/`imagesrcset` in index.html. Assets are (re)generated by `scripts/build28-prepare-images.js (removed by ARCH-1)`; **photo filenames deliberately avoid an `lp-` prefix** so they never trip the crispness/image guards. New guard: `scripts/landing-hero-verify.js (removed by ARCH-1)` (photo+srcset+fetchpriority present, scrim is a flat non-gradient wash, **measured WCAG-AA contrast ≥4.5:1 over the real composited image at 1280 & 390 px**, no fabricated proof in the band) — 18/18; existing `landing-funnel-verify` 24/24, `landing-crispness-prod` 34/34, `landing-image-verify` 18/18, `no-emoji`/`brand-glyph` all still green; DSF3 screenshots in `docs/build28-2026-07-30/`. — **BUILD-12 (2026-07-18): product shots are now LIVE DOM/SVG, not raster screenshots, and the founder letter is Jonathan's real voice.** The hero (goal thermometer + retention card), the queue, the receipt, and the how-it-works trio are React components (`HeroShot`/`QueueShot`/`ReceiptShot`/`ImportShot`/`ClimbShot`, module-level in Landing.jsx) that reproduce the real product components with real / clearly-sample-labeled values — built to match the already-crisp `RecoveryCalculator` card; the recovery-email moment was already DOM (`.lp-email`). All `lp-*.webp` assets, their srcsets, the `GOAL_OVERLAY` constant, the index.html hero preload, and `scripts/landing-capture.js (removed by ARCH-1)` were removed. The one motion (goal bar filling to its true 22%) is now a real CSS bar (`.lp-goal-fill`, `@keyframes lpFill`, off under reduced-motion) instead of an overlay on a screenshot. The founder band's `TODO-founder-voice` marker is gone: the letter is now Jonathan's own "Why I built Steward" (dad built the donor CRM; the mid-sized-nonprofit gap; the flat-price/0%-fee promise; "I'll fix it this weekend"). Per the no-competitor-names decision, the source draft's named competitors were replaced with "the legacy tools"; the avatar is still a placeholder for a real founder photo. Crispness is verified against **prod-served bytes**: `landing-crispness-prod.js` **34/34 vs prod** + `landing-image-verify.js` **18/18 vs prod** + `landing-funnel-verify.js` **24/24 vs prod**; Lighthouse **mobile 99 on prod** (LCP **1.6s** — DOM text, down from BUILD-11's 2.7s image LCP; CLS 0.011). Committed DPR-3 prod crops: docs/landing-crispness-2026-07-18/ (visibly sharp — the human gate); layout: docs/landing-funnel-2026-07-18/. — Prior register (BUILD-07/BUILD-11) unchanged below: **BUILD-07 book-register rebuild (2026-07-17), extended into an honest funnel with heart + an interactive wedge (BUILD-11 Build B, 2026-07-18)**. BUILD-11 added: (1) **browser-window chrome** around the hero (`.lp-frame`/`.lp-frame-bar` — window dots + `app.stewardapp.dev` URL pill) so the product reads like a real app — the chrome lives OUTSIDE `.lp-shot-wrap`; (2) an **interactive recurring-loss calculator** (`RecoveryCalculator`, `.lp-calc`) — a slider for monthly recurring giving → the annual involuntary-churn loss (`× 12 × 24%`, midpoint of the cited 20–30% range, assumption shown), client-side, honest math not a flattering invented recovery %; terracotta = the leak, green = Steward's job to win it back; (3) a **founder band** with a human avatar slot + "the person who answers your email" line. **`TODO-founder-voice`** marker (in-code, section 6): the founder letter is a DRAFT written FOR Jonathan and must be replaced with his own words (his three open questions — why he built it / who he pictures using it / the promise he'd be embarrassed to break) before shipping as final; the avatar is a placeholder for a real founder photo (never a stock portrait implying a team). Lighthouse **mobile perf 96** (LCP 2.8s throttled, CLS 0.011) against the local preview of the BUILD-11 build — the additions (calculator ~1KB JS, CSS chrome) added no new assets, so the prod-CDN 96 baseline holds; re-confirm against prod after deploy. Verification: `docs/landing-funnel-2026-07-18/` (desktop-full, hero-3x with chrome, calculator-3x, mobile-full) + `landing-funnel-verify.js` 24/24 + `landing-image-verify.js` 12/12 (crispness invariant still holds — chrome didn't degrade the hero). — Original BUILD-07 description follows: **rebuilt wholesale (BUILD-07, 2026-07-17)** in a warm-serious book register: serif hero ("Donors don't leave. They drift. Steward notices."), three-true-numbers subhead (0% platform fees / flat price / 20–30% involuntary recurring churn), three alternating "product moment" sections (real captures: live home queue, the verbatim DEFAULT_DUNNING_BODY email with sample values, the real /receipts/preview PDF), dark money strip ("Your donors give to you. Only you."), the kept-and-refreshed "Where Steward Is Today" candor section with a founding-partner mailto ask, a founder letter (draft flagged in-code for Jonathan's edit), and a real-links-only footer. Honesty commitments preserved: no testimonials, no invented numbers, every claim checked against this file. **`.lp` must carry its own cream background** — index.html's inline `<body style="background:#030712">` beats any stylesheet. The one motion: a CSS overlay on the hero capture's goal bar (measured geometry, fills to its true 22%, ~6s loop, removed under prefers-reduced-motion). CTAs: Start free → /signup; "Talk to the founder" → real Calendly modal (calendly.com/xjca2006) with the founder email visible. **Images (BUILD-08 Phase A, recaptured LOSSLESS + 3x in BUILD-10 Part 2, 2026-07-17)** by the committed `scripts/landing-capture.js (removed by ARCH-1)` (see its bullet above): six images (lp-home, lp-queue, lp-receipt + How-it-works steps lp-import, lp-attention, lp-climb), each **1x + `-2x` + `-3x` LOSSLESS WebP**, tight element crops displayed near native text size via explicit width/height + a full 1x/2x/3x srcset; the receipt is trimmed to its content (no more empty white bottom half); GOAL_OVERLAY re-measured from the manifest. The q92-lossy / 2x-max BUILD-08 assets read grainy on retina — see the landing-capture.js bullet for the diagnosis + fix; the invariant is now enforced by `scripts/landing-image-verify.js (removed by ARCH-1)`. New numbered **"How it works" section** (`.lp-hiw-grid`, 3 steps: import → see who needs attention → watch the numbers climb) sits between the product moments and the money strip. Lighthouse **mobile perf 96 against prod CDN** (warm; LCP 2.7s — a cold-CDN first run measured 91, still ≥90; the LCP element loads the 174KB 2x hero, not the 630KB 3x). Verification: docs/landing-retina-2026-07-17/ (DPR-3 hero/queue/receipt crops — crisp text) + docs/landing-2026-07-17-phaseA/ (layout screenshots).
- /client/src/pages/LoginPage.jsx — login, writes localStorage directly; post-login redirect is `/dashboard` (was `/today`)
- /client/src/pages/SignupPage.jsx — signup
- /client/src/pages/WelcomePage.jsx — 5-step onboarding that finishes with real data, not a blank slate (org basics → import donors → set first goal → first impact metric → finish). See "Onboarding flow" below.
- /client/src/pages/GivePage.jsx — public donation page at /give/:orgSlug
- /client/src/api.js — apiFetch, streamAI, adaptData helpers
- /server.js — Express backend (all routes)
- /auth.js — auth middleware (requireAuth, requireAdmin)
- /db.js — the Postgres pool and query helpers (`pg`, `server/db/`)

## Key files
- client/src/components/Donors.jsx — donor list + ALL importers; `DonorImport` is now exported (was module-private) so WelcomePage's onboarding flow can reuse it directly as the import step's centerpiece
- client/src/components/Finance.jsx — **reintegrated + redesigned (BUILD-09, 2026-07-17)**; visible in nav again (see "Finance (reintegrated)" below)
- client/src/components/Settings.jsx — includes an Impact Metrics admin panel (create/edit/delete), mirroring the existing Custom Fields UI pattern
- client/src/components/UpgradeModal.jsx
- server.js
- db.js

## The sidebar (NAV-1, 2026-09-30)

**The rail is GROUPS, and nothing is behind a fold.** Thirteen items in one flat list plus a
"More" disclosure became five short labelled groups and a pinned pair:

- (no label) **Home · Tasks**
- RELATIONSHIPS **Donors · Journeys · Communications** (· Donor Portal, for a portal-tier org)
- RAISE **Fundraising · Events · Grants**
- VOLUNTEERS **Volunteers** — its own product, so its own group
- MONEY **Finance · Reports**
- separated, at the bottom: **Agent · Settings**, then Customize, then Collapse

`client/src/lib/navGroups.js` is the ONE place the shape lives — JSX-free and network-free, the
same convention as `tabRegistry.js` and `homeLayout.js`. The desktop rail, the collapsed rail and
the phone's More drawer all read it, so a group added there reaches all three. Before NAV-1 those
were three separately-maintained lists (`PRIMARY_NAV`, `MORE_NAV`, `MORE_TABS`), which is how the
phone twice came to teach a different product from the desktop (FIX-9 Part E, BUILD-87 F.3.5).
`tabRegistry.js` keeps what a tab IS (label, icon name, who may see it); `navGroups.js` says where
it sits. `PRIMARY_NAV` / `MORE_NAV` / `NAV_MORE_KEY` are retired with the fold they described.

**Literal icons, one per item, no two alike** (`client/src/components/NavIcon.jsx`, lucide-react,
ISC). 20px, stroke 1.75, `currentColor`, everywhere — the rail, the collapsed rail, the phone's
drawer and the phone's bottom bar. The BUILD-20 geometric set (`◈ ♦ ◫ ◑ …`) is still right for a
chip, a table cell or an empty state and was wrong here: a diamond for Home taught nothing, and
two PAIRS shared a glyph (Events/Volunteers both `◎`, Reports/Dashboards both `▤`), so the one
place an icon has a job could not do it. The active item keeps the shared treatment: cream's
shade, ink, 700, a 3px emerald rule on the leading edge.

**Collapsed (GTM-1b 5)**: icons only, the name as `title` + `aria-label`, and a group label
becomes a thin divider — 64px of rail truncates "RELATIONSHIPS" to nonsense, so it draws nothing
rather than something unreadable. Customize is hidden while collapsed.

**Customize, per PERSON** (`client/src/components/CustomizeNav.jsx` + `users.nav_layout` +
`GET/PUT/DELETE /me/nav-layout`). Same shape, same three verbs and the same reset-to-NULL rule as
the Home layout (BUILD-34), and per user rather than per org for the same reason: two people share
an organisation and not a job. An item can be hidden or moved WITHIN its group — never out of it,
because the groups are what made the rail readable. Three ways to move a row (up/down buttons,
drag at desktop, both on a phone). **Home and Settings cannot be hidden** — one is where every
link lands, the other is where you undo a mistake — and `normalizeNavLayout` on the server refuses
it too, which is the half a stale client cannot get past. The merge rules are in `navLayout()`:
an unknown id is dropped, an item the saved list does not name appears at the end of its group and
visible (so a nav item added next month reaches people who customized last month), and a ROLE
default applies only to somebody who has never saved a layout. **A volunteer coordinator starts
with Finance hidden** (`ROLE_DEFAULT_HIDDEN`) — that role sees no giving anywhere else in the
product (VOL-1), so a ledger on their rail was a door to nothing. Nothing else is hidden by
default for anybody. The dialog lists only what this org's PLAN has; a save is written against the
full layout, so a preference about a plan-hidden item is kept rather than dropped
(`reorderWithin`).

**The org's menu, under the person's (NAV-1 menu, 2026-11-10).** `orgs.nav_layout` is the org's
own layout, set by an admin in Settings → Menu or by Jonathan in super-admin → Organizations
(`server/org/menu.js`, `GET/PUT /org/menu`, `GET/POST /admin/orgs/:id/menu`). **Every entry is on by
default for every org**, Auctions and Peer-to-peer included (Jonathan's call); each org hides what it
doesn't use. `personNavLayout()` merges the two: an entry shows only when the org shows it AND the
person has not hidden it, the person's order wins where they saved one, and the person's own choice
about an entry the org hid is kept apart (`mine`) so turning it on again gives it back. Hidden is the
menu only, never a route. Events also shows auctions (an event's Auction panel, and Events → Auctions
at `/app/events?list=auctions`) as an addition; Auctions keeps its Fundraising part and links.
Peer-to-peer is in Fundraising's strip only for an org with a peer-to-peer page. `orgs.mg_views` is
the Major Gifts tabs an org shows (NULL = all four; one = no strip). Both are settings, never an org id.

**Four entries start off (NAV-2, 2026-11-27).** Auctions, Peer-to-peer, Memberships and Major Gifts
are off an org's rail until the org adds them (`DEFAULT_OFF` in `client/src/lib/navGroups.js`, the one
list). The merge rule for the ORG's layer: an entry its saved layout does not name is on, except
`DEFAULT_OFF`, which is on only once the saved layout names it visible; a person follows the org.
Settings → Menu and the person's Customize have two parts: what is on the sidebar (Take off, move)
and **Add to your sidebar** (every other entry, its icon, one sentence from `lib/navPurpose.js`, Add); any
entry but Home and Settings can go either way. **Major Gifts off a person's rail lives inside
Fundraising → Major gifts** (At a glance, Proposals, then the views the org shows), for people with
the permission; `routeMajorGifts(tab, opts, can, { onRail, views })` sends every old link there, and
added to the rail it opens its own page (ASKS-1). Orgs already using one keep it through
`scripts/ops/nav2-keep-in-use.js` (Jonathan runs it after the Ship). The demo and `org_stagewalk`
seed all four on (`server/org/navTurnOn.js`, the one way a script turns entries on). A tab that is in
the background re-reads the menu when it comes back into view, so another admin's change arrives
without a reload.

**A volunteer coordinator could not sign in at all** until NAV-1. Four of the shell's seven
opening reads are refused for that role by the VOL-1 allowlist, correctly and by design, and one
rejection threw in `loadData`, so the whole app rendered "Failed to connect" with the
coordinator's own refusal sentence under it. `coordinator_scope` is the same KIND of answer as
`portal_tier` — the server saying "not for you", not the server failing — and it now gets the same
empty-fallback treatment.

## Active tabs (App.jsx TABS array — current, post-pivot)
dashboard ("Home") → donors → **pipeline** → **fundraising** → grants → communications → **tasks** → **workflows** → reports → finance → settings
*(`portal` is defined in `TABS` but HIDDEN from the CRM's navigation — see the Donor Portal note below.)*

**Desktop sidebar is GROUPED (BUILD-20 Part 3, 2026-07-18).** The flat ~10-item rail now reads as labeled sections (subtle uppercase labels on the BUILD-12 palette): **Home** (ungrouped, top) · **People** (Donors · **Pipeline** · Tasks) · **Fundraising** (Fundraising · Grants · Communications · Workflows) · **Insight** (Reports · Finance) · **Settings** (pinned bottom, unchanged). Config = `NAV_GROUPS` in App.jsx; the sidebar looks each id up in `TABS` (so `TABS` order/lookups elsewhere are untouched). **Pipeline stays a TOP-LEVEL item within People — NOT nested under Donors.** Mobile (`BOTTOM_TABS`/`MORE_TABS`) is unchanged (no grouping). Guarded by `tests/locked-features.test.js`.

**Team-gated surfaces are VISIBLE-BUT-LOCKED, Givebutter-style (BUILD-20 Part 4, 2026-07-18) — one reusable `LockedFeature` wrapper.** Instead of hiding a `[Team]` surface (or showing a bare 403/upgrade card), a Core user sees the REAL surface rendered with the org's **own data behind frosted glass** + an "Unlock with Team — See plans →" overlay. `LockedFeature`/`LockGlyph` live in `shared.jsx` (`LockGlyph` is a monochrome SVG padlock — NOT an emoji, per Part 1). The wrapper dims children (`blur` + `opacity` + `pointerEvents:none`) so the preview is genuinely non-interactive. **Sidebar:** Team-gated items (`TEAM_GATED=new Set(["pipeline"])`) show a small lock glyph for Core users (client tier via `planTier` from `/billing/status`: growth/impact/trialing = team, else core) — visible, not removed. **Surfaces using it:** (1) **Pipeline.jsx** — the board is built once as `const board` and, when `data.locked`, wrapped in `LockedFeature` (the server now returns the Core org's real columns with `locked:true`, see below); (2) **Reports.jsx** — the Solicitations (and monthly per-officer digest) sub-tabs dim the real report body behind the glass when `d.locked`. **GUARDRAIL (do not reopen BUILD-19): reads are visible, WRITES stay server-gated.** `POST /pipeline/:donorId/move` + `/donors/:id/opportunities` are still `requirePlan('team')` → 403; `GET /pipeline` now computes the board for Core too (`const locked = tier!=='team'`, all org-scoped reads a Core user already has) and returns `locked` — it does NOT open a write path. `GET /reports/:key` returns team-only reports to Core with `data.locked=true` (a report is a pure read) BUT the **CSV export of a locked report stays 403** (look, don't pull the artifact out). Guarded by `tests/locked-features.test.js` (source: wrapper + wiring + writes-stay-gated) + live tier gating in `tests/moves.test.js` (Core board `locked:true` with own columns; writes 403/402) + `tests/reports-cadence.test.js` (Core solicitations 200+locked, CSV 403).

**Donor-profile Core/Team split (FIX, 2026-07-19) — the CRM core is Core; only the major-gifts LAYER is Team, and it uses the SAME `LockedFeature` wrapper.** The Pipeline tab was Team-gated but the same major-gifts capabilities sat ungated on the **donor profile** one screen over — a gating hole where a Core (seed) org got the Team features free. Fixed by gating those panels consistently with the Pipeline tab, **without removing the donor profile from Core** (it's core CRM). The split: **Core keeps** (never gated) identity/contact, lifetime/last-gift, giving-history chart, the Gifts & Pledges / Funds / Related / Materials / Activity tabs, tasks/follow-ups, households, planned-giving & designations, tags, notes, and the relationship-owner **display** (read-only). **Team-locked for Core** (real panel behind frosted glass + "Unlock with Team" CTA, via a `lockMajor(children,opts)` helper in `DonorProfile` that reuses the ONE shared `LockedFeature` — plain function, not a `<Component>`, so Team never remounts): the **Pipeline — moves & asks** panel, the consolidated **major-gift rail** (Suggested Move + **Move Stage** + **Wealth Score** + Suggested Actions), the **Sequences** enroll panel, and the **Reassign** control (owner shown read-only; the Reassign button is hidden for Core). The Directory's same controls are hidden for Core too (bulk "Move to stage", bulk "Assign to", per-row "Assign" gate on `teamPortfolios`). **Server-enforced, not just hidden** (`requirePlan('team')` → 403 for Core): `PATCH /donors/:id/stage`, `PATCH /donors/bulk-stage`, `PATCH /donors/:id/assign`, `PATCH /donors/bulk-assign`, `POST /donors/:id/score` (wealth), `POST /sequences/:id/enroll` (plus the already-gated `POST /pipeline/:donorId/move`, `POST /donors/:id/opportunities`, `PUT /opportunities/:id`). **Reads stay visible** for Core so the previews show its own data behind glass: `GET /donors/:id/moves`, `/opportunities`, `/move-suggestions` are un-gated. **This REVERSES the earlier "per-donor stage dropdown is Core-fine" note (BUILD-19/22)** — managed stage changes are now Team; Core sees stage as a read-only label. Client tier probe on the profile is `GET /portfolio/officers` (`isTeam=tier==='team'`). Guarded by `tests/locked-features.test.js` (source: `lockMajor` reuse, panels wrapped, reassign gated, CRM core NOT gated, every write route `requirePlan('team')`, reads open) + live gating in `tests/moves.test.js` (Core→403 / Team→200 on all six routes; Core reads 200). DSF3 screenshots: `docs/donor-profile-gating-2026-07-19/` (core-donor-profile = CRM core visible + major-gifts locked; team-donor-profile = full) via `scripts/donor-profile-gating-capture.js (removed by ARCH-1)`.

Pipeline was **added 2026-07-18 (BUILD-15)** — the moves-management / major-gifts prospect board (see "Moves management & prospect pipeline" below). It sits between Donors and Fundraising; on mobile it's the first item in the "More" drawer (`MORE_TABS`). It is `[Team]`-gated: a Core org sees a graceful upgrade state, not a broken tab.

**Pipeline is a SINGLE canonical surface with ONE gate (BUILD-19, 2026-07-18).** The top-level Pipeline tab (`Pipeline.jsx`) is the ONLY pipeline board. On Core, `GET /pipeline` returns `locked:true` and the client renders the locked state (BUILD-19 shipped a plain upgrade card here; **BUILD-20 Part 4 replaced it with the `LockedFeature` preview — the org's real board behind glass + an unlock CTA — and made the server return the Core org's own columns; WRITES stay `requirePlan('team')`-gated**, see "Team-gated surfaces are VISIBLE-BUT-LOCKED" above). BUILD-15 had left a **second, ungated** board behind — the pre-existing Donors → "My Pipeline" kanban (`DonorKanban`, client-side over `donors.stage`) — so a Core org saw the pipeline locked in one place and wide open in another. BUILD-19 **retired the Donors→My Pipeline backdoor entirely** (decision: pipeline is **purely Team**; Core users get a lightweight "my donors by stage" via the Directory's stage filter). Home's portfolio/pipeline command cards now deep-link to the canonical Pipeline tab (`onNavigate("pipeline")`), not the old donors sub-view. The per-donor `DonorProfile` **Move Stage** control (`moveToStage`, `PATCH /donors/:id/stage`) is **now Team-gated too** (donor-profile Core/Team split FIX, 2026-07-19 — this reverses BUILD-19's earlier "Core-fine single-donor label change" call; managed stage changes are a major-gifts action, Core sees stage read-only). Guarded by `tests/pipeline-gating.test.js` (source-level: no My Pipeline tab / no `DonorKanban` / one gated surface); live tier gating (Core→locked / Team→board / read_only→402) stays covered by `tests/moves.test.js`.

Fundraising was **added 2026-07-18 (BUILD-11)** — see "Fundraising (BUILD-11)" below. It sits between Pipeline and Grants; on mobile it's in the "More" drawer (`MORE_TABS`).

Tasks was **resurrected 2026-07-18 (BUILD-13 Part 1)** — un-hidden AND rebuilt from the deprecated local-state stub into a real API-driven daily-driver surface (see "Tasks (BUILD-13)" below). It sits between Communications and the new Workflows tab. **Workflows** was **added 2026-07-18 (BUILD-13 Part 3)** — the retention-recipes automation tab (see "Workflows engine" below), between Tasks and Reports. Events/Volunteers/Board remain commented out of `TABS` with a `// DEPRIORITIZED` marker — re-enable by uncommenting, nothing else to restore.

Finance was **reintegrated 2026-07-17 (BUILD-09)** — un-hidden AND rebuilt to current design standards (see "Finance (reintegrated)" below). (Analytics was deleted outright — see Strategic pivot; the Reports tab added 2026-07-16 is its deliberate replacement — see "Reports" below.)

**Donor Portal is HIDDEN FROM THE CRM's navigation (2026-09-10)** — the Events/Volunteers/Board move, one level up. `CRM_HIDDEN_TABS=new Set(["portal"])` in App.jsx and `tabAllowed=id=>isPortalTier?PORTAL_TIER_TABS.has(id):!CRM_HIDDEN_TABS.has(id)` is the ONE place the two rules meet (desktop sidebar, mobile More drawer and `navigateTo` all read it; a CRM org asked to go to a hidden tab lands on Home instead). **Nothing is deleted**: `DonorPortalHub.jsx`, `/portal-editor`, every `/portal*` route, `portal_settings`/`portal_pages`/`portal_assets`, and the portal/portal-page/portal-visual/portal-designation/portal-crop/theme-assets suites are all untouched — re-enable by removing one id from one Set. **A `plan="portal"` org KEEPS the tab** (its entire product is that surface; the id therefore stays in `TABS`/`NAV_GROUPS`/`MORE_TABS`, which are the lookup source for both tiers). Settings' **Donor Portal** section was only a POINTER to the tab, so it is `portalTierOnly:true` now and filtered out of `SETTINGS_TABS` for CRM orgs. **GIVING PAGES IS UNAFFECTED** — a different surface, still Settings → Giving Pages, along with Stripe Connect, donor-covers-fees, the org timezone and the public `/give` page. Pinned by `tests/locked-features.test.js`; verified in a browser at the time (CRM sidebar has no Donor Portal item; a portal-tier org's does).

Mobile bottom bar (`BOTTOM_TABS`): dashboard ("Home"), donors, grants, settings
Mobile "More" drawer (`MORE_TABS`): pipeline, fundraising, communications, tasks, workflows, reports, finance (Events/Volunteers/Board are commented out here too)

## Component files (client/src/components/)
- shared.jsx — T (design tokens, now includes `bgDeep` and `terracotta`), fmt, fmtFull, daysDiff, daysUntil, SC, askClaude, buildContext, STAGES, STAGE_THRESH, STAGE_ACTION, TIER_COLOR, donorScore, retentionRisk, moveUrgency, GlobalStyles, Spin, Pill, Card, SectionLabel, AIBtn (default label "Suggest", not "AI Assist"), AIPanel (badge reads "Suggested", not "AI Intelligence"), MetricCard, EmptyState, PageTitle, GivingHistoryChart, TpField, TpYesNo, TouchpointTimeline, VoiceMemoModal (built but currently unused — see "Voice memo capture (shelved)" below)
- Dashboard.jsx — exports `Dashboard` only. **`AIChat` (the global "Ask AI" chat overlay) was removed entirely**, not hidden — see Strategic pivot. `Dashboard` is now the action-queue-first home screen (goal banner, "Needs Your Attention" queue, pipeline funnel, next-grant-deadline tile, Stewardship Debt/First-Touch Delay headline metrics, recurring-gift-at-risk card) — the old 4-card KPI stat row, Quick Actions sidebar, and Recent Activity feed are gone, not just restyled. See "What's built" below for the full description. **(2026-07-15)** Greeting ("Good evening, {name}") lives on the page's own cream background between the nav and the goal card, not inside the dark card. **Greeting windows are `client/src/lib/greeting.js` (`greetingForHour`, JSX-free/Node-testable, ONE source of truth — BUILD-36 B3): evening 5 PM–4 AM · morning 4 AM–noon · afternoon noon–5 PM.** A bare `hour<12` used to say "Good morning" at 12:23 AM; guarded by `tests/greeting.test.js`. Every color on this page is locked to the five-color palette (see "Design system" above) — no exceptions, including hero-metric status coloring. The goal card has an admin-gated pencil/edit control next to the label that reopens the same set-goal modal pre-filled with current values — editing works by submitting a new overlapping `POST /goals` row (there's no `PUT /goals/:id`; `GET /goals/active` always resolves to the most-recently-created row whose period contains today, so a new submission supersedes the old one by design, not a special-cased edit path). Hero-card copy is narrative-first (a sentence of context with the number as supporting evidence), not a bare numeral with a caption. **(2026-07-16)** The metric hierarchy (Retention Rate hero → First-Touch Delay secondary → Stewardship Debt demoted strip) is a deliberate, founder-driven decision (`436a6b5` "demote, don't delete" after live "not a fan" feedback on the debt hero; `d72dbd0` after "wall of cold statistics" feedback) — an older "four equally-weighted drillable KPI cards" ask was investigated (BUILD-04 Strike 3) and resolved as superseded by that feedback; do not resurrect equal-weight stat cards here without new direction.
- Donors.jsx — exports Donors, and now also exports `DonorImport` (reused directly by WelcomePage's onboarding flow) (includes FollowUpTaskModal, LogTouchpointModal, EditDonorModal, DonorProfile, ReEngageView internally). **The Donors → "My Pipeline" kanban was retired in BUILD-19** (the `DonorKanban` component and its `view==="pipeline"` sub-tab are gone) — it was a free, ungated pipeline board that contradicted the Team-gated Pipeline tab; see "Pipeline (single canonical surface)" below. The per-donor Move Stage control on `DonorProfile` (`moveToStage` → `PATCH /donors/:id/stage`) is **Team-gated** (donor-profile Core/Team split FIX, 2026-07-19 — Core sees stage read-only behind the locked major-gift rail; reverses the earlier "Core-fine" note). `DonorProfile`'s Gifts & Pledges tab shows a recurring-gift status chip (Active/Payment failed/Recovering/Recovered/Canceled) + "Send card-update link" button when at-risk — see "Recurring gift recovery" under Database
- Events.jsx — exports Events (EventCard, EventDetail, NewEventPanel, FollowUpModal internally) — **hidden from nav**, code/routes/tables intact
- Grants.jsx — exports Grants (includes GrantProfile, FindGrants internally). GrantProfile now accepts an `initialGrantId` prop for deep-linking (used by the home screen's next-grant-deadline tile)
- Communications.jsx — exports Communications (email campaigns, templates, audience segmentation, Resend API, open tracking, Sequences, Milestone Drafts review queue). Accepts `initialNav`/`highlightDraftId` props for deep-linking from the home screen's queue. See "Retention & stewardship" below.
- Reports.jsx — exports Reports (six fixed reports: horizontal top tabs via `SectionTabs` with the active report's "question this answers" as a subtitle line (was a left rail pre-2026-07-17), param bar, narrative summary line, sortable dense tables, CSV download — see "Reports" section below). Takes `onNavigate`; LYBUNT/SYBUNT/Top-Donors rows deep-link to the donor profile via `onNavigate("donors",{selectDonorId})`.
- Volunteers.jsx — exports Volunteers — **hidden from nav**, code/routes/tables intact
- Board.jsx — exports Board — **hidden from nav**, code/routes/tables intact
- Finance.jsx — exports Finance (SectionTabs: Overview · Transactions · Funds · Budgets · Accounts · Audit Log; includes fund sparklines, Money-in Stripe strip, unified ledger with source badges) — **reintegrated + redesigned to current standards (BUILD-09, 2026-07-17)**; takes `isReadOnly` + `onNavigate`. See "Finance (reintegrated)" below
- Fundraising.jsx — exports Fundraising (SectionTabs: Overview · Campaigns · Giving Pages · Funds); takes `data` + `isReadOnly` + `onNavigate`. **New 2026-07-18 (BUILD-11)**. The money-moving home: live goal thermometer + pace on Overview, campaign cards with live thermometers, giving-page surfacing (QR/embed, links to Settings for CRUD), Funds cross-link to Finance. Every figure is a live SUM(gifts), never a stored counter. See "Fundraising (BUILD-11)" below
- Tasks.jsx — exports Tasks — **hidden from nav**, code/routes/tables intact
- Settings.jsx — exports Settings (Stripe connect, QR code, donation widget embed, team management, invite modal, Custom Fields manager, Impact Metrics manager — same UI pattern as Custom Fields). As of 2026-07-17 the eight former SecHead groups are `SectionTabs` sections (only the active one renders); takes `initialSection` for deep-linking (see App.jsx notes). The Gmail card lives under Integrations (it had drifted under Giving Pages).
- TopBar.jsx — exports TopBar(auth, logout, onNavigate); the BUILD-08 global top bar (search + ⌘K, help menu, user chip/sign-out) — full behavior documented in the App.jsx bullet under "Project structure"
- PlanPicker.jsx — exports default PlanPicker(open, onClose) modal; renders **`CHECKOUT_PLANS`** (the Stripe-wired **Core/Team** set, BUILD-24) from pages/Pricing.jsx; selecting a plan calls POST /billing/create-checkout (maps `core`→`STRIPE_PRICE_CORE`, `team`→`STRIPE_PRICE_TEAM`). Used by App.jsx banner "Reactivate"/"Choose a plan" buttons — NOT the Stripe Customer Portal (see SaaS billing section). **BUILD-24 cutover (2026-07-19):** PlanPicker was repointed from the legacy `BILLING_PLANS` (seed/growth/impact) to `CHECKOUT_PLANS` (Core/Team). Checkout goes live the moment `STRIPE_PRICE_CORE`/`STRIPE_PRICE_TEAM` are set; if unset, create-checkout returns a clean `plan_not_configured` message (no 500). `BILLING_PLANS` is retained in Pricing.jsx for reference/legacy reactivation only — do NOT put it back in the modal. The founding-partner price is deliberately absent from both the modal and the public page (super-admin-only, see "Platform billing cutover" below).
- **Public pricing model (2026-07-18) — Core $149 / Team $299 + Foundation add-on.** `pages/Pricing.jsx` was repackaged from the 3-tier Seed/Growth/Impact display to a **2-plan commercial model** split on Brad's line ("do you have gift officers to manage?" — no → **Core** is the whole product; yes → **Team** adds the major-gifts machine). Core (≤5,000 active donors · 3 users): full CRM + 0%-fee giving, receipts/year-end, households/soft-credit, typed roll-up goals, retention workflows (failed-card recovery + instant gift→thank), reports incl. 3-year/annual, Week-in-Review, org branding. Team (≤25,000 active · 10 users): moves management, officer portfolios, per-officer monthly + solicitations reports, multi-officer digests, full white-label. Plus an opt-in **Foundation Portal** add-on (grant-lifecycle mgmt; price TBD → "Ask about the add-on" CTA, no price shown). **This was a PUBLIC-SURFACE-ONLY pass** (deliberate scope, user-confirmed): no Stripe rewire, no plan-enum change, no donor-band/active-donor enforcement — the backend still runs seed/growth/impact via `orgPlanTier`/`PLAN_LIMITS` (all-records counting). The page's CTAs route to the free trial (`/signup`) / founder contact, never a live checkout against non-existent Prices. **Honesty guard (same rule as Landing):** every listed feature is live EXCEPT Team's "custom domain / remove Steward branding" (white-label custom-domain is a deferred tier per BUILD-13) — it renders with a "Coming soon" chip rather than a bare live claim. **Early-partner pricing stays off-menu** (never rendered on the page/app/admin). The `active donors, not every record` band language is forward commercial positioning (not yet enforced). Screenshots: docs/pricing-2026-07-18/ (desktop + mobile). A full billing cutover (create $149/$299 Stripe Prices, migrate orgs, implement active-donor counting + hard bands) is a separate, deliberate backend task — NOT done here.

## Routing (IMPORTANT)
- / → Landing (public)
- /login → LoginPage (public)
- /signup → SignupPage (public)
- /welcome → WelcomePage (auth required)
- /dashboard → App/AppShell (auth + onboarded required)
- /give/:orgSlug, /give/:orgSlug/:pageSlug, /give/:orgSlug/:pageSlug/:fundraiserSlug → Donate.jsx (public — org-wide page, Giving Page, and peer-to-peer fundraiser page, one component, not three forks; see "Giving Pages"/"Peer-to-peer fundraising")
- /fundraiser/manage/:token → ManageFundraiser.jsx (public, token-authenticated — a peer fundraiser's own "edit my page" screen, no login)
- /admin → AdminDashboard (super admin only — RequireSuperAdmin guard checks localStorage npe_user.isSuperAdmin)
- App.jsx renders <AppShell /> directly — NO internal router

### The marketing site is prerendered (CONTENT-1, 2026-10-03)
- Every marketing route (client/src/marketing/routes.js) is rendered to static HTML at build time, so a crawler's
  first response holds the h1, the body text, the head tags and the structured data with no JavaScript run.
  `npm --prefix client run build` = browser build, then `vite build -c vite.prerender.config.js` (a Node build of
  marketing/prerender.jsx), then `client/scripts/prerender.mjs`, which writes `dist/<path>/index.html` per route plus
  sitemap.xml, rss.xml and robots.txt. It adds about a second and fails the build on a page with no h1, two h1s,
  or a title or description another page has.
- The untouched SPA shell is `dist/app.html`. vercel.json's catch-all rewrites to `/app.html`, never `/index.html`
  (which is now the prerendered homepage), so the app, /login and an org's giving page never open on top of the
  homepage's HTML. Vercel serves a file before any rewrite. scripts/ci/local-preview.js does the same.
- In the browser main.jsx is unchanged: it renders over the prerendered HTML with createRoot (no hydration), so a
  page that renders differently signed in (pricing) is correct either way.
- A marketing page must render on the server: no window, document or navigator during render (only in effects and
  handlers). The prerender build points pricing.jsx's `useAuth` import at a signed-out stub instead of main.jsx.
- Head tags and structured data come from client/src/marketing/seo.js (Organization on Home, BreadcrumbList from the
  page's crumbs, FAQPage from any FaqS, DefinedTerm on glossary pages, Article on articles). The sitemap and robots.txt
  are written from it too; client/public no longer holds either.
- Articles are one markdown file each in client/src/marketing/articles/ (frontmatter documented in articles/index.js).
  The glossary is one module, client/src/marketing/data/glossary.js, one page per term.

## The actor on every write (moved from the old CRITICAL WORKING RULES)

- **The actor on every write (BUILD-75 C.1):** every INSERT into an actor table (gifts, donors, pledges, tasks, campaigns, grants, events, households, opportunities, receipts, giving_pages, planned_gifts, volunteers, board_members, fin_transactions, sequences) records `created_by`/`created_by_name` — a user id for a human, a system identity string ("system:stripe-webhook", "system:workflow:<recipe>", "system:auto") for a non-human path, never null on a new write. `tests/actor-stamp.test.js` fails the build on an unstamped, unclassified insert. NULL means "predates BUILD-75" — never backfill guesses.

## Admin data integrity
Diagnostic tooling added after manually deleting test-user rows in Supabase's Table Editor left open questions about orphaned data (see "Current priorities" — the actual investigation is still outstanding, this section documents the tooling only).
- `GET /admin/data-integrity` (requireAuth + requireSuperAdmin) — reports orgs with no matching `users` row, plus dangling foreign-key references to deleted user IDs, without changing anything.
  - `DANGLING_USER_REF_CHECKS` — columns that reference a user but aren't unique/required, checked for stale IDs: `interactions.created_by`, `donors.assigned_to`, `donor_materials.uploaded_by`, `milestone_drafts.reviewed_by`, `note_reminders.sent_by`, `board_reports.generated_by`, `fin_audit_log.user_id`, `ai_log.user_id`, `invites.invited_by`.
  - `DANGLING_USER_ROW_CHECKS` — whole rows keyed to a now-missing user: `gmail_connections.user_id` (org-scoped), `password_reset_tokens.user_id` (not org-scoped).
- `POST /admin/data-integrity/fix` (requireAuth + requireSuperAdmin) — nulls the dangling FK references found above; does NOT delete orgs or donor/gift data as a side effect (orphaned-org cleanup is a separate, deliberate action — see below).
- **`DELETE /admin/orgs/:id` cascade fixed** — was missing `milestone_drafts`, `note_reminders`, `donor_materials`, `planned_gifts` (all ordered BEFORE the `donors` delete, since they carry `donor_id` FKs), plus `board_reports`, `fundraising_goals`, `impact_metrics`, `metric_snapshots`, `email_suppressions` (org_id only, no ordering constraint). Use this route (not manual table deletes) to remove a throwaway/test org — it deletes everything scoped to the org in FK-safe order.

## Database — key tables and columns

## Key patterns
- TpField and TpYesNo MUST stay at module level (not inside components) — defined in shared.jsx. Moving them inside a component causes React to remount inputs on every keystroke.
- Donor wealth score: POST /donors/:id/wealth-score → calcWealthScore() uses 5 components (giving history, recency, frequency, capacity signals, engagement). DB columns: wealth_score, capacity_tier, score_confidence, score_last_updated, score_rationale. TIER_COLOR maps tier → hex color.
- Finance sync: every gift saved via POST /donors/:id/gifts also inserts a row in fin_transactions with donor_id set — one-way sync, no double-write on edit.
- Sample data flag: `is_sample BOOLEAN DEFAULT false` column exists on donors, gifts, grants, events, event_attendees, campaigns, interactions, tasks, fin_transactions, fin_funds, volunteers, board_members. Clear route deletes in FK-safe order (children before parents). Sample funds use hardcoded IDs: `fund_smpl_general`, `fund_smpl_edu`, `fund_smpl_capital`.
- STAGES in shared.jsx is an object array (with color/label). Communications.jsx uses a plain string array called STAGE_LIST — kept separate to avoid shadowing. **(2026-07-15)** Stage colors are locked to the five-color palette (see "Design system"): prospect=bgElevated, qualify=gold, cultivate=greenMid, solicit=green(accent), steward=greenDk, lapsed=terracotta — deliberately alternating green shades with gold/terracotta rather than four greens in a row, so adjacent pipeline stages stay visually distinct. prospect specifically avoids `T.ink` (a dark column-header hex), which would make prospect's left-border accent invisible against a same-color column background. This cascades automatically to the Pipeline Funnel (Home) and the CSV-import stage-assignment preview (`Donors.jsx`'s `STAGE_COLORS`, now derived from `STAGES` instead of a separate hand-maintained palette). (The Donors → My Pipeline `DonorKanban`, which this note originally also referenced, was retired in BUILD-19 — see "Pipeline is a SINGLE canonical surface".) (It previously also cascaded to Analytics' Pipeline Velocity chart — Analytics deleted 2026-07-16.)
- All AI features stream through /ai/stream on backend via askClaude (= streamAI from api.js).
- Stripe Connect: POST /stripe/connect returns a Stripe account link URL; /stripe/webhook handles payment_intent.succeeded and checkout.session.completed.
- Activity log templates: LogTouchpointModal in Donors.jsx has per-type prompt templates. On save, if type is Call/Meeting, a follow-up task is silently created and a toast shown.
- Mobile: GlobalStyles() in shared.jsx is the single CSS home for all @media(max-width:768px) rules. Use className + !important to override inline JSX styles.

## Custom Fields
- `custom_fields` table: id, org_id, label, field_type (text/number/date/dropdown/checkbox), options (JSONB), required (boolean), field_order, show_in_directory (boolean, default false), created_at
- `custom_field_values` table: id, org_id, donor_id, field_id (FK→custom_fields ON DELETE CASCADE), value (TEXT), updated_at. UNIQUE(donor_id, field_id)
- `GET /custom-fields` — list org fields ordered by field_order
- `POST /custom-fields` — create field (admin only)
- `PUT /custom-fields/reorder` — reorder fields by passing `ids` array (MUST be declared before `PUT /custom-fields/:id`)
- `PUT /custom-fields/:id` — update field (admin only)
- `DELETE /custom-fields/:id` — deletes values then field (admin only)
- `GET /donors/custom-field-values/all` — returns all custom_field_values for the org as `[{donorId, fieldId, value}]`. Declared BEFORE `GET /donors/:id` to avoid Express collision.
- `GET /donors/:id/custom-fields` — returns fields + values joined (LEFT JOIN) for a donor
- `POST /donors/:id/custom-fields` — upsert a value for a field on a donor (ON CONFLICT DO UPDATE)
- Settings.jsx: Custom Fields section between Team Members and Account Actions. Field manager with add/edit/delete. Dropdown type shows option builder.
- DonorProfile (Donors.jsx): Custom Fields section shown only when org has custom fields (cfData.length > 0). Inline edit per field with appropriate input type. A screen shows a value with `showCustomValue` ("Feb 7, 2027"); a file writes it with `renderCustomValue` (2027-02-07). Never swap them. (FIX-196)

## Org_id scoping (security)
- All donor/grant/task/volunteer/board endpoints use AND org_id = ? on SELECT, UPDATE, DELETE
- calcWealthScore scopes gifts and interactions queries by both donor_id AND org_id
- Stripe webhook looks up org by stripe_account_id (per-org), then inserts scoped records

### Which organization a piece of work is for (FIX-99, part 1: it only watches)
`server/db/orgScope.js` keeps the organization a piece of work is for, beside the request or job it belongs to. It blocks nothing
and changes no statement and no answer. The next part makes the database itself hold the wall, so new code should say it now.

- **It is named where somebody is let in:** `requireAuth` (a support session too), the API key's door, the donor portal's session.
  A job is named from its queue row by `jobQueue.runOne`, always: one whose row has none names none, and never inherits the
  organization of whoever was clicking.
- **`forOrg(org, fn)`** when code outside those doors works for one organization: a sweep reaching each one in turn, a public page
  once its organization is known. **`acrossOrgs("why", fn)`** when the work is meant to cross them, with the reason in words. Never
  use `acrossOrgs` to quiet the list or to make a test pass.
- **Reading the list.** `/ops`, "Places that name no organization": each line is a file and line, the first table with `org_id` in the
  statement, and how often in the last 14 days. Most are right as they are (sign-in, a webhook's first lookup, the queue's own
  upkeep). Line numbers belong to the build named beside them. Each process saves its share every five minutes
  (`server/admin/unnamedList.js`, rows `walls:…` in `ops_snapshots`).
- **"An answer held another organization's rows"** is the serious one: code working for one organization was given another's. One ops
  alert a day for a place. It is an urgent fix of its own, and its details never go in a public PR.
- **What it can't see:** a total, a change, or an answer without `org_id` in it. A zero is not proof.
- `/health` is public, so it has `walls` ("watching", "starting" until the tables are known, or "off") and two counts, never a place. `DB_WALLS=off` turns the watch off at a restart.
- **Every new connection in both pools first sends `SET ROLE NONE`** (`pools.js` `asItself`). Today it does nothing. When the next part
  works as a weaker database user, a rollback to this build could be handed a pooled connection still set to that user, and see no rows.

## Files and assets are private unless placed on a public page (FIX-20)
- `portal_assets.is_public` is set ONLY where an admin places an image on a public page: the logo and header, impact, widget, campaign, event, auction and recruitment page images (`putThemeAsset({ ..., isPublic: true })`). Everything else is private: waivers and application uploads (`volapply`), conversation attachments (`ixfile`), grant documents, cheques and faces (`person`), video thank-yous.
- `GET /portal-assets/:id` serves a public asset to anyone. A private one needs a signed-in user of the owning org (`requireAuth404` in auth.js, org read from the stored row). `/interaction-files/:id` and `/grant-documents/:id` need the session AND the signature. Every refusal is the same 404 a missing id gets.
- The client fetches a private file with the session and saves the bytes (`client/src/lib/downloadFile.js`). A bare `<a href>` to a private file cannot work, because the session is a Bearer header, not a cookie.
- Still on their own signed or token doors, by design: person and cheque photos (`/person-photos`, signed, rendered in `<img>`), and a video thank-you (`/v/:token`, it reaches the donor).
- Pinned by `tests/tenant-matrix.test.js` §11.

## An import ends with ANALYZE (PARITY-3)

- Postgres plans from statistics it gathers on its own schedule, not when a file lands. With none it
  guesses one row per table and re-runs the giving-level aggregate once per gift: Harborlight's Mid group
  page took 31.8 seconds cold and 0.29 after one ANALYZE. `middleware/analyzeAfterImport.js` runs ANALYZE
  on the import tables after every successful import write, and `scripts/ci/seed-demo.js` runs the same list
  last. A new import route is covered by the middleware's path list, so add its path there.
- The giving-level condition computes its aggregate once (`WITH s AS MATERIALIZED` in
  `donorStatus.tagCondition`), so even a database with no statistics stays near two seconds, not thirty.


## The sales CRM is no org's data (SALES-1)

- `/ops → Sales` is Steward's own CRM. Its tables are `sales_*` with **no `org_id`**: they belong to no tenant, so no org export, seed, tenant query or org route reads them. Only `server/admin/sales/`, its DDL (`server/db/ddl/sales1.js`) and the staging seed (`scripts/ops/sales-staging-seed.js`) name a `sales_` table; `tests/tenant-isolation.test.js` fails on any other file that does.
- Every route is behind `/ops`'s door (`opsOnly`: 404 to anyone who is not a live super-admin, read from the users row on each request).
- It reads a customer org only through counts and dates (last sign-in, people count, trial end, ONBOARD-2's MRR and gates), never a donor's name, email or gift.
- No seed writes sales data on prod; the staging seed writes a made-up book.
- Part B: the sales mailbox lives in `sales_mailboxes` (sealed with aad "sales"), never in an org's `mailbox_connections`. Only mail involving a sales contact's address or a prospect domain is stored (`email.keeps`), and nothing is sent. Partner payouts are `shared/numbers/partnerPayout.js` on ONBOARD-2's MRR.

## Background work is for live orgs, and the queue keeps its own bookkeeping small (SCALE-5)
- **A per-org background sweep reads `liveOrgIds(query)`** (`server/orgs/liveOrgs.js`): not archived, and of a
  kind a person looks at (customer, prospect trial, demo; `orgKind.isLiveOrg`), with CREO kept by id. A call
  scoped to one org (a person pressing a button, `onlyOrgId`) is never filtered. Billing, deletion, retention
  and sends a person scheduled are not sweeps for this rule. `tests/scale5.test.js` §3 lists the sweeps.
- **Smart moves run for what changed.** The five-minute tick works live orgs with a change since its kept mark,
  read from `org_changes` (the same per-statement record orgSummary uses), one org at a time on one connection.
  A nightly pass sweeps every live org once in its own 2–6 AM, for lapses only the date makes
  (`server/smartMoves/`). Don't add a second list of doors for "changed".
- **A claim is one statement; an empty queue is asked by one lane with a growing wait** (`JOB_POLL_MS` up to
  `JOB_POLL_MAX_MS`, default twice the poll: 2 s), and an enqueue in the worker's own process wakes it at once.
  Heartbeats are one write per process for every run it holds, at most every 30 s. The database wake
  (`NOTIFY steward_jobs`, `server/jobs/wake.js`) is built but **off unless `JOB_WAKE=on`**: on the load profile
  it slowed a gift's POST (p95 671 vs 495 ms). Turn it on only with a load run showing the gift path unchanged.

- **A read is bound to the tab's org too (FLOWS-20, after HARDEN-1).** `client/src/lib/orgBinding.js` sends
  `X-Steward-Org` on every API call with a token; `middleware/orgBound.js` answers a read whose page org is not the
  session's 409 `org_changed` (the banner), never another org's "not found". `/me`, `/me/orgs`, `/health`, `/auth/*` and
  `/support-session/*` pass, so a tab can always learn where it is.

## A screen that shows people, gifts or tasks listens (FIX-71)

`scripts/ci/live-reads.js` fails a component that reads them and is not on `useLive`, `useLiveRev` or `useLiveRead`. An exception
goes in `live-reads-allowed.json` with its reason.

## A refused question is never an empty answer (FIX-128)

- **A read may forgive a missing table, never a missing column.** A table can be missing because a database is older, or because
  the worker builds it the first time it is needed (`42P01`). A column is missing because the question is wrong (`42703`), and
  answering "nothing found" to that hides a bug from everyone. A catch that forgives names `42P01` and throws the rest.
- **A file handed to a person is whole or it fails.** Their data copy, an export and an erasure never leave a part out quietly.
- **A missing column is logged and fails the smoke walk.** `server/db/missingColumn.js` writes `[db] missing column` once per
  statement per process, with every quoted value masked and the text cut at 200 characters, and the error is thrown on as before.
  It covers the pool's `query` and the setwise pool. A statement inside a transaction is not covered.
