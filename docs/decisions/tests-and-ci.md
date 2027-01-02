# Tests, CI and deploys

Read this when you touch a test, a guard, the battery, the pre-push hook, CI, a deploy, or the local scratch stack.

## Rules
- **A green PR merges by itself, on top of main as main is then (FIX-129).** `automerge.yml` turns auto-merge on, and GitHub
  squashes the PR when its own `test` passes. **There is no merge queue:** main has no queue rule, and GitHub offers one only
  to a repo an organization owns. `ci.yml`, `automerge.yml` and `keep-current.yml` still answer for one (QUEUE-1: the
  `merge_group` event, `Tell an ejected PR which suite`), so it would work the day a rule is added. Main doesn't require a PR
  to be up to date, so builds don't merge main in to stay current; only for a real conflict. The squash is an ordinary push
  to main: `deploy-staging` runs once per merge SHA and STAGE-3's overnight hold applies.
- **A PR on hold runs its quick checks only (HOLD-1).** With `no-automerge` on it, `tree-check`, the guards and semgrep run,
  the plan and the shards don't, and `test` is red and says "On hold, not tested". It is red, not skipped, because GitHub reads a
  skipped required check as passed. Taking the label off runs that same run again, whole (`hold-off.yml`, `scripts/ci/hold.js`);
  it does the same for a run cut off before it read the label. One that tested everything is never run again that way: a label is no second try. The label is read when `tree-check`
  starts. So a held PR's last step takes about an hour when GitHub is busy: take the label off as soon as the hold is over.
- **Main tests the newest waiting version (HOLD-1, Jonathan 28 Dec).** Before a main run takes its eight machines, it steps
  aside when a newer waiting run contains its commit and another main run still has shards to finish and none failed (`scripts/ci/newest-main.js`, in the plan
  job). It cancels only itself: a run that is testing, deploying or walking staging is never stopped, a hotfix never steps
  aside, and whatever reaches staging is fully tested. When main goes red, look at every merge since the newest version whose `test` job
  passed (a run still walking staging isn't listed as green): the
  ones that stepped aside show as cancelled. Their own `test` runs on their pull requests still say what each one passed.
  **One short line for main.** GitHub serves one workflow's jobs on one branch in the order they came, so main's versions wait
  behind each other, not behind pull requests: on 29 Dec a deploy stood over an hour behind the first jobs of versions nobody
  would test. After each merge `main-line.yml` keeps the oldest and the newest waiting version and stops the ones between. It
  never stops one that has begun its plan, a hotfix, or one it can't read, and stops nothing once the newest has failed a job. One that has waited over
  three hours may hang, so the next oldest is kept too. A new job in `ci.yml` that runs before the tests goes
  in `BEFORE` in `newest-main.js`; until it does, no version that has it is stopped early.
  When the newest is red, take the red suite and run only that one on the merges since the newest version whose `test` passed, halving each time.
- **When main moved during a PR's run, the limits are checked again before the merge (FIX-129).** #940 and #934 each kept
  Donors under 520 KB and were 520.4 together; the only file they shared was a document. The last steps of `test` ask where
  main is. If it hasn't moved, that is all. If it has, `scripts/ci/late-check.js` puts today's main under the PR in the job's
  own folder (a clash is red, in words), then runs the guards job's scans, `page-budget` and Home's first look, then the
  suites both changes reach (own file, import or route), shortest first, up to five minutes, and names the ones it left. If
  main moved again meanwhile, the limits run once more, once. It only adds: main still runs everything on that mix, and
  nothing trusts a late check for a tree. It is in `test`, not a job of its own, because a new job waits in line.
- **A marketing-only change skips the battery and takes the marketing lane (FASTLANE-1).** A change
  is **marketing-only** when every changed path (both sides of a rename) is under
  `client/src/marketing/**`, `client/public/front/**`, `client/public/team/**`,
  `client/public/fonts/**`, `assets/stock/**`, `docs/**` or is any `*.md`, and nothing else. One path
  outside that list (a server file, `client/src/pages/**`, `/login`, `shared/**`, a workflow,
  `package.json` or a lockfile) means the full battery, exactly as before; `/login` is deliberately not
  in the lane because it signs customers in. `scripts/ci/change-lane.js` is the one classifier (docs,
  marketing or full, with a summary line saying why) for a PR, a queue run and a push to main;
  every doubt (no base, no paths, an unreadable diff) says full. On `marketing` the guards and semgrep
  run, plus the `marketing` job (build-local-dist.sh with the brand guard and prerender,
  `tests/onboard4.test.js`, and `scripts/ci/marketing-pages.js` loading `/`, `/about`, `/how-we-help`,
  `/steward-way` and `/book` in Chromium); `plan` and `shard` skip, and `test` is green only when the
  guards, semgrep and the marketing job all passed. On the push to main, `tree-already-passed.js`
  trusts a run only when that run's lane covers the push (the battery covers everything, the
  marketing lane covers marketing and docs, docs covers docs), read from the run's own jobs.
  A marketing or docs run tested only the change, so it is trusted only when main's own run for the
  commit the push sits on (`github.event.before`) passed; otherwise main runs the battery.
  FASTLANE-2: until 2026-12-29 it didn't for a marketing push: that push kept the marketing lane, so 6d02da62 could reach
  staging over ten merges nobody had finished testing. Now every push takes the full lane, and an untrusted marketing
  push runs the battery with the marketing job beside it.
  FIX-129: its `test` passed (or was skipped because that tree had passed) is enough while its staging deploy and walk are
  still going. `test` running, red, cancelled or missing is not, nor is a run that ended red after it.
  docs-only is unchanged. `tests/change-lane.test.js` holds the rule.
- **A change inside one product takes that product's lane: 15 minutes, not the battery (LANES-1, 2026-12-16).**
  *The target is 15 minutes from push to a green `test`.* The lanes are `product:programs`, `product:outreach` and
  `product:atlas`. A PR or queue run takes one when every path that isn't docs belongs to that one product (its modules, its
  screens, its suites; `docs/architecture/products.json`) and none of these is true, any of which says `full`:
  - a Core, Money or Imports path (Money until MOVE-MONEY, Imports until MOVE-IMPORTS), or two products;
  - a path with no product: `server.js`, `db.js`, `package.json`, a lockfile, `.github/`, `scripts/`, `tests/lib/`, the
    quarantine list, or a suite marked `all`;
  - a file named for sign-in, sessions, roles, access or scope; one that records or takes money (`recordGift`, Stripe, a
    write to a money table) or holds DDL;
  - a changed server line that is a route or its sign-in check, or that sets or filters by `org_id` (tenant-matrix proves
    those, and only the battery runs it);
  - a change to `products.json` beyond that product's own entries. That file picks the tests, so it is not docs.
  `scripts/ci/change-lane.js` decides and says why in the run summary ("all 6 paths are Programs (volunteers, events)").
  **What runs:** the guards and semgrep; that product's suites, `core-contract`, `tenant-isolation` and smoke-walk on that
  product's screens (required: the gate works the list out itself and refuses a plan without one); then, while the plan stays
  inside its time, the suites the diff reaches and the `all` suites that touch the product (`scripts/ci/lane-suites.js`).
  `test` still needs every one to run once and pass on its first run (SIGNAL-1, the quarantine and the count ratchet
  unchanged). **Main always runs the full battery** on the merge, whatever lane the PR took: the plan job is named for its
  lane, and `tree-already-passed.js` trusts only a run of the whole battery for a product push. Staging deploys only after
  it. A product PR that main then finds red is fixed in the next PR or reverted.
  Found by replaying history: none of the last 400 merged PRs would have taken a product lane, because Steward's PRs cross
  products or change a shared suite. The lane pays off as the MOVE builds and smaller PRs land. `tests/change-lane.test.js`
  §6 holds the rule.
- **Every test has a product (LANES-1).** `scripts/ci/suite-products.js` works it out from what each test imports, names,
  calls and opens, each time a lane is chosen or planned; nothing is written down (PIPE-2), so there is no list to go stale or
  to conflict in. A change that moves a test between products takes the full battery (`change-lane.js` compares both sides). A test of two products, of the whole tree, of sign-in, or a browser
  walk is `all`. Never sort one by hand: add the test.
- **A marketing-only merge is not held overnight (FASTLANE-1).** `deploy-staging` asks
  `change-lane.js --since-health` what changed since the commit staging's web serves. When that is
  only the marketing site or docs, STAGE-3's hold does not apply: inside the walk window the static
  frontend deploys at once and web and worker (which would restart under the walk) wait for the
  release, which re-runs the job after the window; outside the window it deploys web, worker and
  frontend like any merge, so Ship's card (it needs all three on one commit) is never left behind.
  Everything else keeps the hold. Prod still moves only on Ship.
- **Every check a ruleset might require runs on `merge_group` (QUEUE-1).** A required check that
  never reports on the queue's commit stalls the queue forever. `ci.yml` (`test`) and `codeql.yml`
  run there. `invariants/approved` is a commit status judged on the PR's head *before* it can enter
  (automerge does not enqueue a PR without it); on `merge_group`, `invariants.yml`'s `queue` job
  copies the queued PR's head status onto the queue's commit (success only if it was success, else
  failure, never pending). A new workflow that might be required adds `merge_group:
  types: [checks_requested]`; `tests/pipe1-pipeline.test.js` checks the ones we have.
- **Every sentence in `docs/INVARIANTS.md` is guarded, and a guard says which (GATE-1).** A test that
  guards a sentence has `// guards: INV-<n>` in its opening comment, and the sentence lists it under
  "Guarded by". `scripts/ci/invariants-check.js` (guards job) fails either side missing. A new sentence
  takes a `Retest:` night (the one with the fewest). Editing the list waits for Jonathan's Approve on
  /ops (`invariants/approved`); a build never sets that status.
- **Every fleet FAIL ID has a line in `docs/fleet/ids.json` (GATE-1).** Fixed means
  `tests/fleet/<ID>.test.js` exists and opens with `// fleet: "…"`, `// inputs: …` and
  `// fixed by: <BRIEF>`; no test can reach it means `unreachable` with why. `untested` is only for the
  IDs fixed before fleet tests existed (W-1101 to W-1128). The same check holds it.
- **The browser legs run in CI.** The `test` job installs Playwright + Chromium (pinned to the
  version `~/steward-qa` runs, cached on that version) and sets `REQUIRE_BROWSER=1`, under which
  `helpers.browserLegOrSkip` turns "Playwright not found" or "client/dist not built" from a quiet
  SKIP into a red suite. Before GTM-1a, `smoke-walk` asserted 104 things on a laptop and 0 in CI —
  and `smoke-walk` is the only coverage screens have. Every deploy for months went out on a battery
  that had never opened a page. (GTM-1a)
- **Playwright's system packages (.deb) cache refreshes itself.** `install-playwright.sh` says `fresh=true` and
  the set's hash when apt had to download anything, and ci.yml saves under `pw-debs-…-v2-<hash>`; every restore
  goes by prefix, newest first. One fixed key saved only on a miss went stale when Ubuntu shipped security
  updates: each shard fetched 110 MB from a mirror that stalls, the install took 8 minutes, and a 36-minute
  shard overran its 45-minute job (DEAD twice on 6470361b). (main-fix #731)
- **Only a LEG skip excuses a suite from the count ratchet.** `shard-combine.js` reads
  `legSkips`, written by `tests/shard.sh` from the `[leg-skip]` marker, not every line containing
  the word SKIP. It used to be the latter, and `smoke-walk` prints one informational SKIP per tab
  hidden from the CRM — so the one suite that covers every screen was exempt from its own floor on
  EVERY run and could have dropped from 104 assertions to 2 without a word. (GTM-1a)

- **Boot the scratch server from the recipe in the header of `tests/run-all.sh`, not the one in
  `tests/README.md`.** The README's recipe lacks `TEST_MODE`, `SESSION_CACHE_TTL_MS=0` and the
  two network flags, and without those flags thirteen suites red-light on a 404. (BUILD-87)
- **A new suite goes into `CORE` in `run-all.sh`, and into `CLIENT_SUITES` in `tests/affected.sh`
  if it reads client source.** A suite outside `CORE` never runs in CI or on push. (BUILD-86)
- **Read CI after every push to main** (`gh run list --branch main --limit 3`). The pre-push
  hook runs lint plus affected suites only, and a red `test` job skips both deploy jobs, so a
  pushed commit is not a deployed one. (BUILD-88c, BUILD-91)
- **CI runs on `main` only.** A push to a build branch is gated by nothing, so run the battery
  locally and say that CI gates at the merge. (BUILD-99)
- **Verify a deploy by what is actually live, never by the config that claims to gate it.**
  `node scripts/ci/status.js` compares HEAD, origin, the backend's `buildSha` and the frontend's
  `build-sha` meta. The `deploy-vercel` CLI job ignores `vercel.json`'s `deploymentEnabled`. (BUILD-92)
- **Verify the frontend by CONTENT, not HTTP status.** The SPA rewrite answers a missing asset
  with 200 and `index.html`. Fetch prod's `main-*.js` and grep for a string your change added.
  (BUILD-91)
- **The route inventory is generated, never committed** (ARCH-1). `tenant-matrix` writes
  `.generated/route-inventory.json` from the live router on every run, and `security` reads it
  through `tests/lib/routeInventoryFile.js`, which rebuilds it when a route file is newer. A new
  route needs no inventory commit. By hand: `node scripts/ops/build75-route-inventory.js`.
  (BUILD-84, ARCH-1)
- **A new parameterized route needs a tenant probe (a `bResolver` entry) or a reasoned
  `PARAM_EXEMPT` entry** in `tests/tenant-matrix.test.js`. (BUILD-86, BUILD-100)
- **The inventory reads every route module, and every route's auth chain must be read** (REDTEAM-1).
  `scripts/lib/routeInventory.js` scans `routes/`, `server/` and the root files as well as `server.js`,
  and falls back to the live chain's named middleware for a route registered in a loop. A route
  it still cannot read fails the matrix unless it is public by design (`PUBLIC_UNREAD`). Before
  this, 398 routes were filed as public and skipped the auth wall and the cross-tenant probe.
- **Org B's ids go in the BODY too** (REDTEAM-1, matrix §8, `tests/lib/bodyCrossProbe.js`). Every
  authenticated write is sent org B's ids in every spelling, once all at once and once one row
  at a time, with its path on org A's own rows; no row of org A's may then point at org B's, and
  org B's row counts must not move. A new write route is probed by itself; one that can't be
  goes in `BODY_EXEMPT` with a reason. New fixtures for the matrix go in `tests/lib/matrixMoreIds.js`.
- **Add every new table to tenant-matrix's reset list, children before parents.** This includes
  children whose FK is nullable. Otherwise one crashed run leaves the suite unable to re-run.
  (BUILD-87, BUILD-100)
- **Classify every new `scripts/*.js` in `tests/script-guards.test.js`.** A script that writes
  resolves its target through `scripts/lib/prodGuard.js` (`writerBase`/`writerDbUrl`). (BUILD-84)
- **State-diff manifests are the money-flow spec.** Review an edit to one like a schema
  migration, and never loosen one to get a build green. Use `DISCOVER=1` only to author a
  manifest, and `{d:0}` means "must not move". (BUILD-43)
- **Every org is born with a chart of accounts.** A fixture that deletes an org clears
  `fin_transactions`, `budgets`, `accounts` and `fin_funds` first. (BUILD-58)
- **Put only recorded real payloads in `tests/fixtures/external/`, each with a `_provenance`
  stamp.** `external-fixture-provenance` rejects a hand-written one. A mock proves arithmetic,
  never a boundary. (BUILD-57, BUILD-58)
- **Pin a golden whose comparisons are all its own. Synchronise a suite that asks the server a
  question about now.** A pure fixture pins to its `anchorDate`, and a clock-relative suite
  derives its expectations from `civilToday()`. (BUILD-84)
- **When a test steps the date forward, land on a weekday and derive the expected count from the
  date you chose.** A flat `+1`/`+8` days fails every Friday under the weekend rule. (FIX thread row)
- **The server accepts a pinned `now`/`today` only when `testMode()` is true.** Production ticks
  pass no clock. Do not synchronise an assertion to "whatever the window says right now". (BUILD-94)
- **A test reads the clock through `tests/clock.js`.** Fixtures say "hours ago" from `testNow()`,
  and "earlier today" with `earlierToday()`, which never crosses the org's midnight. A fixture that
  needs an exact relation to now passes `testNow()` as a parameter instead of writing SQL `NOW()`.
  Prove a clock-relative suite at three times of day with `STEWARD_TEST_NOW=<instant>` (server,
  suites and the shard's database all move; the instant must not be earlier than the real clock)
  and `STEWARD_TEST_DB_TZ=UTC TZ=UTC` for CI's zone. No test reads the real clock: the
  `real-clock` arch-check is a hard rule over every file under `tests/`, and a "today" is the org's
  day (`civilDay()`, `dayOffset(n)`), never `toISOString().slice(0, 10)`, which is the UTC day.
  There is no weekend pin. (FIX-42, CLOCK-1)
- **A suite that needs an hour pins its own; it never asks the run to.** Use
  `runPinnedOrContinue(__filename, { at: () => nextNyHour(21) })` (`tests/lib/pinnedStack.js`) to
  get a server and database of its own at that instant. The run's clock is untouched. (FLAKE-2)
- **A test that watches background work hold it; never race it.** "Part way through" is held at a
  step by a TEST_MODE-only advisory lock (`server/imports/testHold.js`, `tests/lib/importHold.js`).
  It is never caught by polling a job that a fast runner finishes first. A truth check that reads two
  surfaces in turn drains the org's queue first (`drainQueue({ orgId, scores: true })`). (FLAKE-2)
- **A real boundary is proven by a `SELF_REFUSING` drill against the real service, and an
  undrilled one is decided or goes in `NEEDS-JONATHAN.md` (never a new `BLOCKED-*.md`).** Examples are `scripts/ops/build58-stripe-drill.js`
  and `scripts/ops/build95-cheque-drill.js`. (BUILD-57, BUILD-58, BUILD-95)
- **A walk checks the status of every write it makes.** An ignored 409 lets a walk pass against
  its own broken fixtures. It also fails on any console error, not only on a `pageerror`. (BUILD-84)
- **Never `JSON.stringify` a payload and then substring-search it.** Walk the payload with
  `leaks()`/`textMatch()` from `tests/helpers.js`, which `build84` §4 enforces repo-wide. (BUILD-84)
- **A guard that greps source for a forbidden string must strip comments first**, or the file that
  explains the rule fails it. (BUILD-89S, BUILD-90)

- **Never write Postgres's `?` jsonb operator in a query.** db.js turns every `?` into a parameter; use
  `jsonb_exists(col, ?)`. `availability ? ?` was a syntax error on prod for weeks. (FIX-27)

- **The truth check knows units (FIX-60).** `tests/lib/units.js` holds the rules: a figure drawn as money
  opens a source that adds up money and shows a currency sign, a count never does; a total foots to its rows
  (money to the cent, a count to its rows); a fee is less than its gift and net is gross less fee.
  `assertSurfacesAgree` runs them over every report's figures and the bookkeeper's rows (`skip: ["units"]` to
  leave out), and smoke-walk over every `<Figure>` on every screen (it reads `data-kind`, `data-source-params`
  and `data-shown`, which Figure.jsx writes for it) and every fee column. Both of SWEEP-5's bugs, planted back,
  go red.
- **The truth check's answer is the key, never the app (TRUTH-1).** `tests/keys/truthKey.js` computes every
  number from plain rows by definitions written out in it (money is hard credit; lapsed by person with the
  pledge hold; a household once; deposited is a deposit run or `deposited_on`), and imports no app code;
  `tests/keys/fromDb.js` reads an org's rows with plain SELECTs. `assertSurfacesAgree` compares every surface to
  the key and to each other. A real-shaped file's key is built from its cells (`tests/keys/build-keys.js`,
  committed as `tests/keys/*.key.json`, rebuilt and checked by `tests/truth-key.test.js`) and passed as
  `ctx.fileKey`. A disagreement logged in `docs/defects.md` is marked in `tests/lib/knownDefects.js` and passes
  only at exactly the value its defect predicts; it still prints as KNOWN. Change the key only when a definition
  changes, never to match a screen.
- **A move that changes nothing proves it (SPLIT-1).** `scripts/ci/route-diff.js --against <ref>` boots both
  trees on a loopback database and compares every route's method, path and middleware chain (each layer's name
  and a hash of its source, a relative `require` read as its file's name), the `app.use()` layers above each
  route, the order of every two routes that can answer one request, and the stitched `readSource("server.js")`.
  CI runs it in shard 1 on every PR and prints the diff; on a `split-*` branch it is `--strict` and a line fails
  the PR. Planted for SPLIT-1: a dropped `requireAdmin`, `/donors/:id` moved above `/donors/duplicates`, and a
  changed statement each go red. `readSource` reads the pieces of `routes/crm.js` in crm.js's own order
  (`splitOrder.json` "routes/crm.js"), wherever they now live, so a suite that reads server.js's source sees
  the text it always did.
  In CI the ref is the main the run was built on (the merge commit's first parent), never the newest main:
  a later merge would otherwise turn runs already waiting red (#977, 28 Dec).

- **A race is replayed, not waited for.** `raceHold.at(name)` (`server/shared/raceHold.js`, TEST_MODE
  only) stops a write at a named point; the suite holds `test-hold:<name>` from its own session
  (`tests/lib/raceHold.js`), starts the second writer, and counts waiters in its own database with
  `waiters()`. The journey Thread race is held at `journey-open:<donor>:<journey>`. (RACE-1)
- **An in-process server never closes a kept-alive socket on its own timer.** A suite that boots
  server.js in its own process shares one event loop with its fetch; a synchronous stretch past
  Node's 5 s keep-alive timeout (access2's router walk, ~5.4 s on CI) let the server's timer reset
  the next request's socket on Linux ("fetch failed", ECONNRESET). `helpers.untilReady` sets the
  in-process server's `keepAliveTimeout` to 0 first (`tests/lib/inProcessServer.js`), so every
  in-process suite boots through `untilReady`. (FLAKE-5)
- **No test turns the run's clock into a UTC day.** `new Date(testNow() + n * DAY).toISOString()
  .slice(0, 10)` is a day ahead of New York from 7 PM Eastern; take days from `tests/clock.js`
  (`civilDay`, `dayOffset`). script-guards holds the lines that predate the rule and fails a new
  one (`tests/lib/runClockDays.js`). (FLAKE-5)

## Gotchas
- **Never write GitHub's skip-ci marker (square brackets around "skip ci") in a commit message or PR body**,
  not even to describe the error digest. A squash merge copies every commit message into one, GitHub honours
  the marker anywhere in it, and the merge to main then runs no CI and deploys nothing. HARDEN-1's merge
  (269724f) did exactly this; a follow-up PR deployed it. No commit carries it, not even the error digest's. (HARDEN-1)
- **The error digest is one GitHub issue per day** ("Error digest, Oct 19, 2026"), edited if that day's issue
  is already open, posted with the workflow's own token and only `issues: write`. Never a push to main and
  never a pull request: FIX-38's pull request needed three repo settings and a second token. (FIX-44)
- **The real-AI run is started by hand only** (`gh workflow run nightly-ai.yml --ref main`, $2 cap, cost in the
  run's summary line). No schedule and no push trigger, pinned by `tests/script-guards.test.js`. The
  post-deploy prod AI smoke in ci.yml is the only AI call CI makes on its own. (FIX-44)
- **CI's battery is a matrix of eight jobs, planned once (CI-2).** A `plan` job writes the shard plan
  from the cached timings and every `shard (n)` job runs its shard of THAT plan (`SHARD_PLAN`,
  `SHARD_ONLY`), on its own runner, Postgres and client build. The job named `test` (the check main's
  ruleset requires) reads every shard's result: a crashed shard, a suite that did not run exactly once
  (`tests/lib/shardResults.js`, also checked by `every-test-runs` with `SHARD_RESULTS`), a failed suite
  or a lower pass count is red. Timings live in the Actions cache; main's `timings` job copies a
  trusted run's into main's cache, because a PR's cache is visible to that PR only. Locally `SHARDS=n bash tests/run-all.sh` plans
  the same way; `SHARD_SHUFFLE=<seed>` gives a random plan to prove the suites are independent. The
  scratch Postgres allows 100 connections, which holds about three shards beside other sessions: six
  on one laptop fails with "too many clients already". CI has a Postgres per shard.
- **Each shard's machine runs two suites at once (CI-SPEED-2).** `SHARD_LANES=2` in ci.yml (one lane locally
  unless set): each lane has its own database (`…_lane2`), server, preview and ports, and takes the next suite of
  the shard's list by making its claim folder, so a suite runs in one lane only. One lane left the four cores 22 to
  58% busy. Eight jobs, not six, because one runner can be a quarter slower than the next; not more, because
  GitHub's Free plan runs 20 standard jobs at once (https://docs.github.com/en/actions/reference/limits,
  "Job concurrency limits") and a run has at most 10 going, so two still fit.
- **Each lane has its own Postgres (FIX-129).** Whether a stored answer is current is decided with `pg_snapshot_xmin`, which
  counts open writes in every database on the server, so a long write in one lane turned `gift-summary` and
  `scale2-same-numbers` red in the other. CI's shard has two services and names them, a port a lane, in
  `SHARD_LANE_PGPORTS`; a laptop names none and shares one. A lane whose server and suites don't name the same database, or
  whose database has no tables, refuses to start (`tests/lib/lane-db.sh`). A suite takes its server from `DATABASE_URL`, never
  from a port written in it. Keep the waits a suite has for a busy server: laptops still share one.
- **A suite that measures time says `// battery: solo — <reason>` and never shares the machine (CI-SPEED-2).** It runs
  after both lanes have finished their shared suites. A limit missed only beside another suite means the suite is
  missing this line; the limit never goes up.
- **A suite too long for one shard is split by its own file: `// battery: parts ENV=a,b,c` (CI-SPEED-2).** Each part is an
  entry of its own, `import-systems@neon`, run with `ENV=<part>`, planned, timed, retried and counted like a suite;
  `entries()` in `tests/lib/suites.js` lists them. Every part must run exactly once or the `test` gate is red, and a
  suite's pass count is the sum of its parts'. By name on a laptop: the whole suite, or one part. Quarantine, retry
  rules and `affected` go by the whole suite's name.
- **A suite's own server must not leave a job running (CI-SPEED-2).** Every write in every suite waits for the queue
  (`tests/lib/drainQueue.js`), so one row held by a process that had exited froze whatever ran next, 30 s a write, for
  ten minutes: caught freezing `menu-deletes`, and the likely cause of #915's three stalls. `suiteLimit.js` clears such a row when a suite ends
  (`tests/lib/leftoverJobs.js`), and a stall report lists the jobs running and whether their process is gone.
- **A wait names what it waits for, and a `.catch(() => {})` on one hides that it never comes (CI-SPEED-2).** Ten suites
  waited out their full limit on every run for something the screen no longer draws. When a screen's test id goes, grep `tests/` for it.
- **A browser suite may sit in any shard (CI-2).** Each shard holding one walks its own dist: in CI it
  builds client/dist for its API; locally the first such shard gets client/dist and the rest a copy
  with the API origin rewritten (`scripts/ci/dist-for-shard.js`), named in `STEWARD_DIST`. A suite
  that reads the dist takes its path from `tests/lib/dist.js`, never a fixed `client/dist`.
- **A suite never reads another suite's leftovers.** A check that sweeps "every org in the database"
  checks only the orgs its own suite made, and a fixture's stored totals come from `donorSummary.js`,
  never an INSERT. A shard's database is shared by whatever the plan put beside it. (CI-2)
- **A browser leg that SKIPs exits 0, and `run-all` counts it as a PASS.** After a battery, run
  `grep -l SKIP $SUITE_LOG_DIR/*.log`. A fresh worktree has no `client/dist`, so all of its browser
  legs skip. (BUILD-88a, BUILD-96)
- **A `client/dist` built before a rebase, a merge or an uncommitted client edit is stale, and is rebuilt.**
  `scripts/ci/dist-fresh.js` is the one check: built against this API, from HEAD, with no change to the
  client's inputs since (the stamp `build-local-dist.sh` writes). The sharded battery and the pre-push
  hook both rebuild through it; a hand-run `SHARDS=1` battery does not, so run it first. (PARITY-2, FIX-60)
- **For a browser leg, build dist with `scripts/ops/build-local-dist.sh` and serve it with
  `scripts/ci/local-preview.js` on :4173.** A dist with only `VITE_API_URL` breaks the portal paths.
  `vite preview` has no rewrites, whatever that script's closing echo says. (BUILD-75, BUILD-89S)
- **`npx vite build` skips the brand guard.** `npm run build --prefix client` runs
  brand-allowlist, then `eslint src` (no-undef and rules-of-hooks are errors), then vite. (BUILD-96)
- **Two PIDs on `lsof -ti:4173` mean a stale preview is answering.** Its `/portal-assets` returns
  `index.html`, and the suite times out as if the product broke. Kill it and serve one. (BUILD-89S)
- **Kill a server by port: `kill $(lsof -nP -iTCP:5601 -sTCP:LISTEN -t)`.** `pkill -f "PORT=5601"`
  never matches, so the old server keeps serving stale code. (BUILD-92)
- **Do not touch the shared scratch stack while a battery runs against it, and do not edit
  `run-all.sh` mid-run.** A red run made during edits or reboots tells you nothing, so re-run it
  clean before reading any failure. (BUILD-94, BUILD-95)
- **The shared `steward_loadtest` gives false reds.** Settle a disputed failure on a clean
  database (`dropdb`/`createdb`, then reseed). Check `WHERE org_id` before blaming your code for
  another suite's rows. (BUILD-92, BUILD-96)
- **Parallel worktrees need their own port block, database and `SUITE_LOG_DIR`.** Examples are
  5661/4203 and 5671/4213. Avoid 5631, which `drift.test.js` hardcodes. Two sessions in one
  working tree cost a build two reverts. (BUILD-92, BUILD-98, BUILD-99)
- **One battery that boots servers at a time, per machine (HARDEN-1).** `run-all.sh` takes
  `/tmp/steward-battery-<uid>.lock` (atomic `mkdir`, holding the pid and who) for every run that
  boots its own servers: the sharded battery and any `SHARD_SELF=1` selection, even one suite. A
  second such run prints who holds it and waits; a lock whose pid is gone is taken over. A serial
  run against an already-booted `$BASE` (pre-push, `affected.sh`) boots nothing and takes none.
  CI is unaffected (one runner per shard). `BATTERY_LOCK=0` skips it.
- **`npm run affected` does not take the battery lock (CI-SPEED-1).** It runs ten minutes of
  suites on its own database and server, so two fit at once: it takes its worktree's slot and one
  of two machine slots (`scripts/ci/affected-slots.js`, the same pid and takeover rules as below)
  and waits at most two minutes before telling the builder to push. The battery lock stays for a
  full local battery, which only Jonathan asks for.
- **A flake is closed by counts (FLAKE-3).** Loop it 30 times on main to see it red, fix it, then
  30 in a row green locally and on CI (`repeat.yml`). One green rerun closes nothing.
- **A failed suite runs once more, inside the shard, and a pass the second time is named (FLAKE-4).**
  `tests/lib/run-suite.sh` reruns it in the same job; fails twice is red as before. A pass on the
  retry keeps the build green and is written down: `"flaky": true` in the shard result, the
  `flaky` artifact (`flaky.json`), a `FLAKY: <name> passed on retry` line and a PR comment from
  the `test` gate. The nightly (`flaky-nightly.yml`) lists suites flaky in 3+ runs in 7 days in
  the open issue "Flaky suites (nightly)": the next FLAKE build's input. Never retried:
  `tenant-matrix`, `security`, and any suite whose file says `@no-retry`
  (`tests/lib/retryPolicy.js`); Repeat sets `SHARD_RETRY=0` so it counts every red run. The
  retry is not a fix: a flake on the list still gets a FLAKE build.
- **Green means every suite in every shard passed on its first run (SIGNAL-1).** The retry still
  runs, but a pass on it is red in the merge report (`scripts/ci/merge-report.js`, the last step of
  `test`), by name, with the first run's error. The report reads every attempt of the run, so a red
  shard re-run to green stays red with its attempt named; it counts every shard job's conclusion,
  not only its result file, so a killed shard is red. An attempt that stopped at setup before any
  suite ran is a note, not a red. "Re-run all jobs" makes
  GitHub delete the earlier attempt's files: that attempt is excused only if its own `test` job ended green,
  and is DEAD otherwise (CI-SPEED-2). `npm run affected` runs with `SHARD_RETRY=0` and its last line
  says "not green" on any red, touched or not.
- **A suite that boots server.js in its own process ends with `closeDb()` (FIX-88).** It stops the job queue first and hands back what it
  held. A bare `process.exit` leaves a job "running" for ten minutes, and every write in the suites after it waits 30 s.
- **Every suite has its own time limit (CI-SUITE-LIMIT).** Three times its recorded seconds, from 5 to
  45 minutes, its retry included; 20 for one never timed (`tests/lib/suiteLimit.js`). A suite past it is
  stopped, its log ends with a STALLED line, it is red by name and never retried, and the shard runs the
  rest. Before it is stopped, `<suite>.stall.txt` beside its log says what the machine, the server's open
  requests (by route) and the database's statements and locks were doing, with no values, rows or secrets
  (CI-SPEED-2, `tests/lib/stallReport.js`). The shard job's own 70 minutes is the backstop: a job that reaches it names nothing.
- **The whole battery runs on main twice a night, in two shuffled orders (FIX-129).** `battery-nightly.yml` is set for
  00:20 UTC, because GitHub starts scheduled jobs here 5 to 11 hours late (every day, 16 to 28 Dec 2026). It lets any other CI run finish first (an hour at most, then it skips and says so), and starts `ci.yml` by hand twice, one
  after the other. It gates nothing, deploys nothing and comments on no PR. What failed or passed only on its retry goes in the
  "Flaky suites (nightly)" issue, with the order's number: `gh workflow run battery-nightly.yml -f orders=<number>` runs that
  order again.
- **A flaky suite is fixed or quarantined, and a quarantine ends (SIGNAL-1).** `tests/quarantine.json`:
  suite, cause, added, until (at most 28 days on). A quarantined suite still runs and is reported
  yellow; on its until day it gates again. tenant-matrix and security are never quarantined, and a
  refused entry is itself red. Fix the suite and delete its line; never move a date to keep one.
- **Five endpoints have a time budget, and the nightly load run fails when one is over on two nights running (SPEED-5,
  SPEED-7).** p95, at 2,500 people with 10,000 gifts (the walk org's size) and at 30,000 people, each size judged on its own
  (Room to give at 30,000 only):

  | Endpoint | Budget |
  |---|---|
  | `POST /donors/:id/gifts` | 800 ms |
  | `GET /donors` (the list as the screen first asks for it) | 800 ms |
  | `GET /donors/counts` | 500 ms |
  | `GET /reports/by-group` | 500 ms |
  | `GET /donors` sorted by Room to give | 800 ms |

  The numbers live in one place, `BUDGETS` in `scripts/load/ten-orgs.js`. Before the twenty users start, the run saves a
  gift and then asks for the other three, so a stored answer never hides the cost of working it out. A miss names the
  endpoint, the size and how many ms over. `node scripts/load/ten-orgs.js budgets` runs that part alone, in under a
  minute, against the local stack. Raising a budget is a decision, not a fix: say why in the PR.
  SPEED-7: the workflow downloads the night before's `load-summary` and passes it as `PREVIOUS`. A budget over tonight
  and under the night before is a warning (in the summary and as a `::warning::`); over again the next night, the run
  fails. With no night before to read, a miss fails. Every other bar (1 s, 10 s, a 5xx, a connection wait) fails on the
  first night, as before. The run also prints the web's event-loop delay and each stall of 100 ms or more inside its
  window, with the routes in flight (`/health.loop`, `server/perf/loopStalls.js`): a budget missed beside a stall is a
  blocked thread, not a slow query. `node scripts/load/ten-orgs.js staging`, inside
  `railway run --environment staging --service web`, measures the same five on staging's walk org.
- **Opening a donor has a statement budget (FIX-96).** Both of the page's requests together send at most 120 statements for a
  person with a full history, and 230 for somebody with one of every kind of row a check covers. `tests/lib/fix96Page.js`, run
  by `tests/profile-speed1.test.js`, reads the count from the server (`trips` in `Server-Timing`, TEST_MODE). Main sent 265.
  Over it, find the read that should have been skipped or kept; the number doesn't move.
- **The nightly also tries forty people (FIX-96).** After the twenty-user run, never instead of it: `ten-orgs.js forty`, three
  minutes, the same limits, on the budgets' rule (over on one night is a warning, on two running is red). Its summary is
  `load-summary-40.json` in the same artifact. Every miss carries its limit and the same number the night before, and the
  issue a red night opens carries those lines (`load/issue.md`). Before each run a fixed piece of work is timed and printed as
  "this machine tonight" beside the usual figure. It explains a night. No limit reads it.
- **Every public page is usable in 2.5 s on a phone, and CI fails when one is not (FIX-74).** `tests/perf-giving.test.js`
  opens each public page type (the simple page, the Story, a campaign, a peer page, the membership levels, an event,
  the membership page and the volunteer page) on the perf-giving phone (Moto G Power, slow 4G, calibrated CPU) and
  fails on Largest Contentful Paint or usable over 2,500 ms, or more than 200 KB of script. It used to warn on CI; a
  budget that only warns is not a budget. A new public page type joins that list in the same PR.
- **The public pages are their own build (FIX-74).** `give.html` is built alone (`client/vite.give.config.js`, copied
  into `dist` by `client/scripts/give-build.mjs`) so a giving page loads one script, not twenty shared chunks over
  six HTTP/1.1 connections, and the looks are in it, not a second wave. `/give`, `/volunteer-page` and
  `/membership-page` all serve it.
- **give.html's inline script is allowed by its hash (FIX-74).** Any edit to that script changes its sha256, and
  `vercel.json`'s CSP for `/give` must carry the new one or the browser skips the script without a word (the early
  data fetch and the hero preload are lost). perf-giving fails when the hash is not in the CSP.
- **A column the counting rule reads goes in the index the totals read (SPEED-5).** FIX-66 made every total read two more
  gift columns and the index (`gifts_person_counts`, at the time `gifts_person_money`) held neither, so every org-wide sum went
  back to the gift rows and the next load night was red. `tests/list5-fast-list.test.js` §0 fails when they part.
- **A red load night opens an issue labelled `load` (SIGNAL-1),** with the run's link and the
  failed steps. Its cause is written on the issue before it closes.
- **A run never removes a lock it does not own (FIX-58).** Every lock goes through
  `tests/lib/battery-lock.sh`: release checks the pid is ours, and a stale lock is taken over only
  under `<lock>.takeover` after re-reading its pid (two waiters on one dead owner used to delete
  each other's fresh lock). A lock with no pid yet is not stale for 10 s. Never `rm` a lock by
  hand, even one that looks stale: let the next run take it over (`tests/battery-lock.test.js`).
- **Every suite runs or says why not (FIX-58, ARCH-1).** The battery finds every
  `tests/*.test.js` itself (`tests/lib/suites.js`); there is no list to add a suite to. A suite
  that cannot run says `// battery: skip — <reason>` in its own file, and a `.spec.js` runs through
  its `.test.js` (`tests/every-test-runs.test.js`). IMPORT-5, SEND-GATE-2 and FIX-55 each merged a
  suite the hand-kept list never ran.
- **A suite that spawns a child server must pass `DATABASE_URL` explicitly.** `run-all.sh` does
  not export it, so the child falls back to :5432. On a non-default port, also match `SINK_PORT`,
  `STRIPE_MOCK_PORT` and `BILLING_MOCK_PORT`. (BUILD-92, BUILD-98)
- **The server caches a `shared/` module it loads with `import()` until it reboots.** Restart the
  server before a prove-able-to-fail run, or the planted defect comes back green. (BUILD-100)
- **Requiring `assetStore.js` inside a test opens a second pg pool with no SSL.** Drive the real
  route instead. (BUILD-100)
- **An assertion behind `|| true`, or after a fixture insert that is `.catch(() => {})`, proves
  nothing.** Reuse fixture orgs with `ON CONFLICT DO UPDATE` rather than a swallowed delete.
  (BUILD-94, BUILD-96)
- **A raw-byte search of a pdfkit PDF finds nothing because the streams are Flate-compressed.**
  Inflate them first. (BUILD-99)
- **A suite that counts `notification_sends` needs a live sink.** Use `startMailSink()` from
  `tests/state-diff.lib.js`, or the sends fail, get queued, and the counts drift. (BUILD-45)
- **Browser-assertion traps:** read the panel the action opened, not the screen behind it.
  `innerText` applies `text-transform`. A synthetic `.click()` misses an `onMouseDown` handler.
  `(hover:none)` needs Playwright's `hasTouch`/`isMobile`. (BUILD-87, BUILD-95)
- **Agent worktrees live under `.claude/worktrees/`, inside the repo.** A guard that walks the
  repo must skip `.claude` or scope itself with `git ls-files`. A worktree's `node_modules`
  symlink is not ignored, so do not `git add -A` it. (BUILD-87)
- **A browser-legged suite that pins :4173 may be driving another checkout's preview.** Read
  `APP_URL` and never hardcode the port. (BUILD-92)

## Where the code is
- `tests/run-all.sh` — the battery: `CORE` list, `SUITES=` subset, exit-code gate, `$SUITE_LOG_DIR`
- `tests/affected.sh` — git range to `FULL`, a suite list, or nothing; used by the pre-push hook
- `.githooks/pre-push` — lint plus affected suites; `PREPUSH_FULL=1` forces the full battery
- `.github/workflows/ci.yml` — `test`, then `deploy-railway` and `deploy-vercel` (`needs: [test]`)
- `tests/README.md` — scratch Postgres, browser-leg env, the flake fix, the subset run
- `tests/helpers.js` — `ok`/`summary`/`login`/`api`/`q`, `leaks()`/`textMatch()`, the localhost guard
- `tests/state-diff.lib.js` — `snapshotOrgState`, `startMailSink`, the manifest asserter
- `tests/tenant-matrix.test.js` + `scripts/lib/routeInventory.js` — the generated isolation battery
- `tests/permissions-matrix.test.js`, `tests/first-login-matrix.test.js` — role and tier data tables
- `tests/deploy-shape.test.js` — every server import resolves inside the Railway artifact
- `tests/script-guards.test.js` + `scripts/lib/prodGuard.js` — script classification and prod guard
- `scripts/ci/status.js` — the post-deploy drift check across HEAD, origin, backend and frontend
- `scripts/ops/build-local-dist.sh`, `scripts/ci/local-preview.js` — local dist and the vercel.json mirror
- `scripts/ops/consistency-audit.js` — the read-only reconciliation against prod, run before a pilot

---

The sections below were moved verbatim from the old CLAUDE.md. Build entries they cite live in `docs/history/` (one file per brief).

## THE TDZ RULE (standing, from BUILD-96 — this class has now cost four builds)

**A module-scope or component-scope `const` must be DECLARED ABOVE EVERY LINE
THAT READS IT. No exceptions, and "it works" is not evidence.**

BUILD-84 (`stageBasis` between `payload` and `stagePreview`), BUILD-89
(`onPanel` below `sHdrPad`, which read it), BUILD-95 (a third time), and
BUILD-96 again — a blanket replace produced `const INK = INK;` in
`TermsPage.jsx`, caught within the minute only because the page was rebuilt.

**Why it keeps costing a whole build each time:** `const` and `let` hoist
without initialising, so reading one early throws `ReferenceError: Cannot access
'x' before initialization` AT RUNTIME, not at parse. Every unit test passes,
`node --check` passes, eslint's default config passes, and the failure surfaces
as a whole screen replaced by its error boundary — or, worse, as a *plausible
domain message* when a `catch` around the render swallows it ("No rows ready —
map at least one column"). Only a browser can tell you, which is why
`rethrowProgrammerError` exists (BUILD-84 FIX) and why the browser legs of the
battery are not optional.

**The grep that catches it** — every `const`/`let`/`class` read above its own
declaration in a file:

`scripts/ci/tdz-scan.js` — run it on a file, a directory, or with no argument for
all of `client/src` and `shared/`:

```bash
node scripts/ci/tdz-scan.js client/src/pages/TermsPage.jsx
node scripts/ci/tdz-scan.js                 # everything
```

It reports two shapes, and only one of them is in the default output:

- **`SELF-REFERENCE`** — `const INK = INK;`, where the read is on the *same*
  line as the declaration, so no line-number comparison can see it. This is the
  form that bit BUILD-96. **Exit code 1, zero false positives on this
  codebase**, and it needs no judgement at all. Getting there took four rounds:
  strip comments/strings/regex literals (`const s = String(v).replace(/\s+/g,"")`
  was read as `s` referencing itself, from inside `\s+`), exclude property
  accesses and object keys (`const blob = await r.blob()`), cut the initialiser
  at the statement boundary (`const in90 = new Date(t); in90.setDate(...)` is
  fine), and exclude a shadowing arrow parameter (`const g = xs.map(g => g.id)`).
- **`reads-above`** — a line above the declaration mentions the name. **Behind
  `--all`**, because it reports ~209 candidates on this codebase and the large
  majority are function parameters that merely share a spelling with a binding
  declared later. It cannot be made exact without real scope analysis. Reach for
  it when you are hunting a blank screen, not as a routine check.

**A scanner nobody runs twice is worth nothing**, which is why the noisy half is
opt-in rather than shipped in the default output.

**Reading the output honestly:** a self-reference is always a bug. Otherwise a
hit is only a BUG when the reading line runs
at module/component evaluation time. A reference inside a function body that is
merely *defined* earlier and *called* later is legal — `Nav()` referencing `INK`
is fine. So triage each hit by asking **"does this line execute before the
declaration does?"**, and when the answer is "only because of call order", move
the declaration up anyway: relying on call order is how the next one of these
gets written.

**And the cheap structural habit that prevents all of it:** in a module, put
every `const` that other top-level code reads — palettes, tables, registries,
caps — in ONE block directly under the imports, above the first function.

## THE SPEED RULE (BUILD-87 — standing, applies to every build from here on)
The verification discipline is not negotiable; the CEREMONY around it is. Five ways to stop paying for ceremony that caught nothing:

1. **Part 0 findings are a DOCUMENT only for an area not touched in the last three builds.** Otherwise the census is **five lines at the top of the first commit**. A findings file re-deriving what the previous build already established is archaeology, not verification.
2. **A test family is the SMALLEST set that catches the regression** — not every combination that could be enumerated. The question is "what would have to break for this to fail", answered once, honestly; a suite that cannot fail is ceremony with a pass count.
3. **Screenshots only when a walkthrough FOUND a defect.** A green walk needs its assertions committed, not its pictures. (The walks that earned their images — BUILD-84's import, BUILD-86's `day 0` and the Board-management collision — all found something.)
4. **Independent parts run in PARALLEL WORKTREES and merge in order.** Sequential work that has no dependency between its halves is just a longer build.
5. **Prod smoke ONCE per push**, not once per commit. `node scripts/ci/status.js` after the push that deploys, not after each one that does not.

**What this does NOT relax:** the full battery stays green before every push, the pre-push hook is never bypassed, a new route still needs its tenant probe or a reasoned exemption, and a guard still has to be PROVEN able to fail. Speed comes out of the paperwork, never out of the evidence.

## CRITICAL WORKING RULES

- **A guard whose number cannot fall is not measuring coverage** (BUILD-75 A.6, from the BUILD-74 date-audit defect: a defective helper counted as one site forever at its definition, so every new call site was invisible and `total <= BASELINE` could never fire while coverage decayed). When you add a guard or assertion: state explicitly what would have to happen for it to fail, and PROVE it fails on a tree where the defect exists (see `tests/date-seam.test.js` §8 — synthetic-tree proofs — for the pattern). Report counts on separate axes separately (expressions written vs values consumed); never sum them into one number.
- After every change, run: git add -A && git commit -m "..." && git push origin main. Always run `git status` and `git log --oneline -3` to CONFIRM the commit landed — do not report work as "done" until git confirms it's committed and pushed.
- **Scripted verification is committed with the feature, not discarded after passing.** Suites live in `tests/` (see `tests/README.md` for the scratch-Postgres recipe). BUILD-02/03 discarded theirs and BUILD-05 had to improvise capture-and-diff parity checks as a result — that's the failure mode this rule exists to prevent.
- **The standard test run is `bash tests/run-all.sh` (= `npm test`) — keep it green.** It runs all 40 self-contained suites incl. `tests/consistency-e2e.test.js` (the cross-surface duplication guardrail, BUILD-23), `tests/workflows-e2e.test.js` (BUILD-25 — workflows fire on live events only), `tests/finance-reports-consistency` / `name-normalize` / `reserved-recovered` (BUILD-26), and `tests/concurrency.test.js` (BUILD-27 — parallel-race guarantees). Boot the scratch server with `STRIPE_WEBHOOK_SECRET=whsec_localtest` AND `RESEND_BASE_URL=http://localhost:5602` first (workflows-e2e captures recipe emails at that sink) — see the boot recipe in `tests/README.md`. Before a pilot goes live, also run the read-only reconciliation audit against prod: `node scripts/ops/consistency-audit.js` (see "Cross-surface consistency" below).

## Deploys — gated behind green CI (deploy rewire, 2026-08-11)
Full before/after + break-glass: `audit/deploy-rewire.md`. The shape:
- **Railway (backend) deploys ONLY from GitHub Actions** — the `deploy-railway` job in `.github/workflows/ci.yml` (push to main, `needs: [test]`, concurrency group `deploy-main` no-cancel) runs `railway up` with the project-scoped `RAILWAY_TOKEN` secret, then polls `/health` until `status:ok` AND `buildSha == $GITHUB_SHA` (5-min timeout, loud failure). **Railway's GitHub auto-deploy trigger is DISCONNECTED** — pushing to main does NOT deploy the backend by itself; the Actions job is the one path. The id is prod's web service, named `Steward` on Railway since 28 Dec 2026 (`nonprofit-erp` before): workflows, scripts and commands name it by id, never by name, so a rename can't stop a deploy. Break-glass when Actions is down: manual `railway up --service 799fdd60-1918-499c-84da-fd572d8abdef --ci` from an authed checkout with `git rev-parse HEAD > .build-sha` first (rm it after; it's untracked ON PURPOSE — `railway up` honors .gitignore, so ignoring it would strip the stamp from the upload. That exact mistake cost the first proof run).
- **Deploy verification surfaces**: `GET /health` → `buildSha` (from `.build-sha`, else `RAILWAY_GIT_COMMIT_SHA`/`BUILD_SHA`, else null — NB Railway does NOT expose the git SHA at runtime, so the stamp file is the real mechanism); the built client carries `<meta name="build-sha">` (vite.config.js, from `VERCEL_GIT_COMMIT_SHA`/`GITHUB_SHA`/`BUILD_SHA`/git). "What commit is live?" is now one curl per side — never guess from route probes again.
- **Vercel (frontend) also deploys ONLY from Actions since the go-live cutover (887bf2e, 2026-08-12)** — `git.deploymentEnabled` in vercel.json turns Vercel's git auto-build off, for every branch and not only main since 28 Dec 2026 (#978), and the frontend goes out through `scripts/ci/site-release.js` alone (active: `VERCEL_DEPLOY_ENABLED=true` + `VERCEL_TOKEN` secret): built before the server moves, shown after it (FIX-158, `docs/decisions/staging.md`) → polls www.stewardapp.dev until `<meta name="build-sha">` == the pushed SHA. **Do not re-enable git auto-build** — that would let a red-test push ship the client; pinned by `tests/email-links.test.js` §5 (vercel.json keeps `deploymentEnabled.main === false`). The ignored-build-step alternative stays rejected (`BLOCKED-vercel-gate.md`). An earlier note here said auto-build was still on — stale since the cutover; it cost one wrong claim in a BUILD-47 report.
- **CI failure logs**: `tests/run-all.sh` keeps every suite's full output in `/tmp/steward-suite-logs-<worktree>/` (CI sets `/tmp/steward-suite-logs/`) and dumps a failing suite's entire output inline under its FAIL line; CI uploads the dir as artifact `suite-logs` on failure. A red run names the assertion, not just the suite.
- **Branch protection**: ruleset `main-protection` (id 20722943) — no force pushes, no branch deletion, requires check-run `test` (strict). Carries a repo-admin bypass so the documented direct-push-to-main workflow keeps working (a ruleset-required check would otherwise reject all direct pushes); the deploy gate does not depend on it. Drop the bypass if the workflow ever moves to PRs.
- The pre-push hook (full local suite) is unchanged — the INNER gate; Actions is the OUTER gate and the only deployer.

## Deploys without downtime (FIX-20 Part 10)
- Railway's healthcheck is a SERVICE SETTING: path `/ready`, timeout 600s (set 3 Oct 2026 through the Railway API). A `railway.json` does nothing: Railway has deprecated config-as-code and the first FIX-20 deploy ignored it. `/ready` answers 200 only after schema init and a `SELECT 1`, so Railway keeps the old instance serving until the new one is ready. Before this there was no healthcheck at all and traffic switched the moment the container started: the PARITY-3 deploy on 3 Oct returned 503 "Database initializing" for 4m45s, measured by UptimeRobot.
- A database that has taken every change (FIX-100, `schema_changes`) skips the old script AND opens the server before the org_creo demo seed, which re-checks in the background (it was ~30s of every prod boot). A new or changed schema still waits for the seed.
- Schema init runs on ONE session with `lock_timeout = 1s` and retries on `55P03` (`ddlSession` in db.js), so an ALTER never queues in front of reads the old instance is serving. Planted without the timeout, a live read blocked 7s; with it, under 1s.
- `/health` stays behind the readiness gate on purpose: the CI poll waits for `status:ok` and the new buildSha.
- DEPLOY-1: ready means every route can answer. `bootGate.need(name, promise)` registers a boot step (the database chain with the custom-field step, a warm pool, the shared ESM modules, the AI client, the Ask modules); `/ready` and the request gate stay 503 until every need resolves, and `/ready` names what it waits for. A new boot step that a route depends on is a `need`, never a timer.
- DEPLOY-1: SIGTERM drains (`server/shared/lifecycle.js`): `/ready` 503, the socket closes, requests in flight finish for up to `SHUTDOWN_GRACE_MS` (25 s), a worker claims nothing more and hands back what it still holds, exit 0. Railway's draining time defaults to 0 (SIGKILL at once), so both services set `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30`.
- DEPLOY-1: the worker has no public address; it writes `process_heartbeats` every 30 s and the web's `/health.worker` carries the newest (role, buildSha). CI's verify step and the AI smoke wait for both builds; the smoke retries a failed Ask once after 15 s and fails on the second, saying both.

## Vercel config
- Root directory: blank (not "client")
- vercel.json at project root handles build
- client/vercel.json has VITE_API_URL env var
- GitHub connected, but git auto-build is DISABLED for every branch (`git.deploymentEnabled` in root vercel.json, #978) — the frontend deploys only from Actions, through `scripts/ci/site-release.js` (see "Deploys" above); backend auto-deploy is disconnected too
- Custom domain: stewardapp.dev → DNS via Vercel nameservers
- Resend domain verified: stewardapp.dev, sends from noreply@stewardapp.dev
- **No fixed sleep for a server to boot, and count only your own statements (FIX-57).** An in-process suite
  waits on `helpers.untilReady()` (GET /ready), never `setTimeout(3500)`. A suite that counts or delays SQL
  counts only the request it is measuring (capture1-zero-day §9: an AsyncLocalStorage entered on the server's
  own `request` event for a marked request, ended by its `finish`); the job worker's polls are not yours.
- **The smoke walk fails on a sentence with a hole in it (FIX-57):** " for .", "Dear ,", two spaces, "undefined",
  "null", "NaN", sampled every 100 ms from first paint, so a loading moment counts.
- **What made seventeen suites flaky, and the rule each left (FIX-62).** Read the failure in hand before blaming the test: seven of them were faults in Steward.
  - The audit row is written as the response finishes, after the caller has its answer. A suite that reads one waits for it (`until`, `tests/lib/raceHold.js`), never reads once.
  - A suite that intercepts requests calls `ctx.unrouteAll({ behavior: "wait" })` before `ctx.close()`. Closed under it, `route.fetch()` rejects with nobody to catch it and Node ends the suite with no summary line.
  - A suite never leaves a page a fixed time after pressing Save. It waits for the response to that press.
  - A suite counts its own mail, rows and SQL (an address or id made for the run), never everybody's.
  - To prove a race, hold it open at a named point (`server/shared/raceHold.js`, test mode only) and let the other side in. Repeating until it fails proves nothing about the fix.
- **A background index is built by `server/db/concurrentIndex.js` (FIX-62).** `CREATE INDEX CONCURRENTLY` that times out leaves an INVALID index; a retry with `IF NOT EXISTS` skips it and it is never read. `buildIndex` drops it first, and says built only of a valid one.
- **A suite that runs a folder of files needs a client when any of them does (FIX-62).** `needsDist` (`tests/lib/suites.js`) reads `tests/<suite>/*.test.js` too; fleet had passed only because another suite on its shard had asked for the build.
- **Three flakes and the rule each left (FIX-65).**
  - **A suite waits for the boot's background indexes before it takes a table's lock.** A fresh server answers /ready and
    then builds `list5`/`scale4` indexes with `CREATE INDEX CONCURRENTLY`, which holds gifts' SHARE UPDATE EXCLUSIVE lock and
    waits for every older snapshot. A whole-database `ANALYZE` (insights2-off-request's seed), `ALTER TABLE … SET` or
    `TRUNCATE` that holds a snapshot and then reaches gifts waits for the build, which waits for it: a deadlock (pg.log,
    16 Dec, `ANALYZE gifts` vs `gifts_person_money`, now `gifts_person_counts`). Call `tests/lib/bootIndexes.js` `untilBootIndexes` first.
  - **A timing bar on a shared laptop says when the machine, not the code, is slow.** insights2 §5's 1,000 ms read
    1,053 to 2,190 ms on the branch at a load of 24 on 10 cores. A bar measured beside a unit (one group's count) did not
    separate the branch from main's shape under that load, so locally a machine busier than its cores gets CI's guard
    and the line says so. A sampled condition (load1-no-jam's "the jam is real") is the most seen over the window, not one look.
  - **A check that needs N abandoned requests makes N, not "48 tries".** On a warm machine an abort often lands after the
    answer; load1-no-jam §3 abandons in rounds until 25 really were abandoned.
  - **A suite that loads its parts by name** (`require(\`./connect2/${name}.js\`)`) depends on every file in the folder:
    `tests/lib/suites.js` `dynamicParts`, read by `needsDist` and by `npm run affected` (a part is the suite's own code).
