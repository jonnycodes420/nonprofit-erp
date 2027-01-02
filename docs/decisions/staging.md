# Staging, shipping and rollback

Read this when you touch the deploy jobs (`ci.yml`, `ship.yml`, `deploy-staging-release.yml`), `/ops`'s Ship card,
`npm run status`, the staging seed, or anything that sends mail or charges money and might
run on staging.

## The rules (STAGE-1)

- **Staging is a second copy of Steward**: Railway environment `staging` (its own `web`,
  `worker` and Postgres) and Vercel project `steward-staging` on `staging.stewardapp.dev`. It
  is told it is staging by `STEWARD_ENV=staging`, and `/health` says `env: "staging"`.
  Prod's says `"production"`. Nothing decides staging from a hostname.
- **Staging never holds customer data.** Its data is `scripts/ops/staging-seed.js --staging`:
  the Harborlight demo (Muse walks it), `org_stagewalk` (the CI walk writes there) and
  `org_stagefixtures` (the real-shaped files, every name made up), torn down and rebuilt each
  run, then scanned for real names. A hit stops the run.
- **Staging never reaches a real inbox or a live card.** `server/shared/stagingEnv.js` runs
  first at boot in every process: a live Stripe key stops it, and every call to Resend (any
  client, any base URL) or a mailbox send is answered in-process and stored in
  `staging_mail_capture`. Do not add a send path that avoids `fetch` (SMTP, a raw socket)
  without making staging refuse it too.
- **A merge goes to staging first** once the repo variable `STAGING_ENABLED` is `true`:
  `deploy-staging` (FLAKE-1's turnstile, then the website built and shown to nobody with
  `vercel.staging.json`, which `scripts/ci/vercel-staging-config.js` makes from `vercel.json`
  with every prod API host replaced, then Railway web and worker, then the website shown: FIX-158), then `staging-walk`, which writes the commit status
  `staging/walk`. Unset, the old prod jobs run exactly as before.
- **Prod moves only from /ops.** "Ship to customers" (super-admins only, 404 to anyone else)
  re-reads staging, the walk and GitHub, and dispatches `ship.yml` for exactly the commit
  staging serves. `ship.yml` checks it again, waits behind any running prod deploy, builds the
  website, deploys web and worker, shows the website, and runs the prod checks and the AI smoke (FIX-158). "Roll back" dispatches
  it for the commit prod served before (`deploy_history`, noted at each web boot). Each press
  is a `prod_ships` row and an audit row naming the commit.
- **Ship is off, with the reason and what turns it on shown,** while staging is not set up, unreachable, not
  saying staging, moving (a run's `deploy-staging` has marked its commit and not finished, or web, worker and
  frontend are on different commits), already what all of prod has, its served version's walk unfinished, being
  run again, not counted or red, or while a ship runs. A merge that is waiting or still in its tests doesn't turn it
  off; the card says this ship doesn't carry it (FIX-263). `MOVING_STEP` in `shipSources.js` is a step's name in ci.yml.
  `shipSources.decide` is the one rule; the card and the press both read it.
- **A pressed Ship goes before the next staging deploy** (FIX-263, `scripts/ci/ship-goes-first.js`). `deploy-staging`, after
  its turn and before the overnight hold, waits until that ship's first check is done, 25 minutes from the press at most.
  Merges and tests never wait, a roll back is never waited for, and no answer from GitHub means staging goes on.
- **A hotfix** skips staging only with the `hotfix` label AND a `Hotfix reason: …` line (10+
  characters) in the PR description (`scripts/ci/deploy-lane.js`). A label with no reason
  goes through staging, with a warning on the run.
- **A build is done when it is live on staging** and its walk is green. Jonathan ships it.

## The website and the server move together (FIX-158)

- **The website is never newer than the server.** An old website on a new server happens in every open tab on every ship, so
  Steward already works that way. A new website on an old server can call routes that server doesn't have.
- **One script asks Vercel for anything:** `scripts/ci/site-release.js` (`build`, `promote`, `back`), with the CLI's version
  written once in it. Every build is `--prod --skip-domain`, tagged `stewardSha=<commit>`, and every path promotes: after a
  `vercel rollback` Vercel stops switching the domains by itself until the next promote.
- **The order, for Ship, staging and a hotfix:** the website is built and shown to nobody; web and worker go out and are
  checked; the domains point at the built website (seconds, no rebuild, no new deployment); then the AI smoke, which can turn
  the run red but can't hold the website back. On a hotfix `deploy-vercel` waits for `deploy-railway`.
- **A roll back moves the website first,** to the deployment tagged with that commit, or a new build when there is none or
  Vercel says no. A roll back that puts a NEWER commit back (undoing a roll back) moves the server first, like a ship.
- **Two said exceptions:** `server_only` (below), and a merge that changed only the marketing site inside the walk window.

| What failed | Where things are | What to do |
|---|---|---|
| Vercel refused the website, or it didn't build | Nothing moved | Ship again when Vercel takes deployments (100 a day on the free plan, the whole team together) |
| Web | The run says where the server was just after: Railway can report an error and still finish | Read `/ops`, then Ship again, or finish as below |
| The worker | Web is new, the worker and the website are not | Press Ship again to finish, re-run the job, or Roll back |
| The promote, three times | Web and worker are new, the website is not | Press Ship again to finish, or re-run the job (either uses the website already built if Vercel refuses a new one), or Roll back |
| The AI smoke | Everything is new | Read the smoke; nothing is split |
| A roll back's website | Nothing moved | Below, if the server is the problem |
| A roll back's web | The website is back, the server isn't: the safe way round | Press Roll back again, or re-run the job |
| A roll back's worker | The website and web are back | Re-run the job: /ops now names the newer commit as "the one before" |

- **A ship that stopped partway can be re-run after staging has moved on,** only when prod's server is already on that commit.
- **`/ops` says when prod doesn't match** (`splitNote` in `server/admin/shipSources.js`): the Prod row names web, worker and
  frontend, and a note says what to press. If staging still serves the server's commit and its walk is green, Ship finishes it.
  A part that can't be read is never called behind. No note shows while a ship, a roll back or a hotfix is running.
- **When the server is the problem and Vercel is down:** GitHub → Actions → Ship → Run workflow, mode `rollback`, `server_only`
  ticked, with a reason. It leaves the newer website on the older server, which is why it isn't on `/ops`. To finish it when Vercel
  is back, run the same roll back there with `server_only` off. Don't press Roll back on `/ops`: that goes to the commit you left. A hotfix has no such
  switch: unset `VERCEL_DEPLOY_ENABLED` and the server goes alone, as it always did.
- **Until it is promoted a build also answers on the project's own `vercel.app` address.** Check www.stewardapp.dev, never that.
- **The Vercel tool prints two shapes.** In an AI agent's container (`CLAUDECODE` or `AI_AGENT` set) `deploy --json` wraps its
  answer; on GitHub it doesn't, and errors are plain words. Try any change to it with `env -i CI=true GITHUB_ACTIONS=true`.
- **The test runs the workflows' own steps** against a made-up Railway and Vercel (`tests/lib/fix158Checks.js`; one case:
  `node tests/lib/fix158Checks.js "promote never"`, with `FIX158_LOG=1` for its output).

## The rules (STAGE-2)

- **Staging says it's staging.** Every page (app, landing, public pages) carries the strip
  "Staging · not what customers see" and titles start "[Staging] "
  (`client/src/lib/stagingStrip.js`). It shows when the build has `VITE_STEWARD_ENV=staging`
  (only `deploy-staging` passes it) or, as a fallback, when the API's `/health` says
  `env: "staging"`. A header pinned to the top of the window adds
  `var(--steward-strip-h, 0px)` to its offset; it is 0 on prod.
- **Drift is caught by name, never by value.** `scripts/ci/railway-drift.js` (the `drift`
  job, push to main and nightly; it blocks nothing) reads each environment with its own token
  and compares build and start commands and variable names. A name prod has and staging
  lacks fails unless `scripts/ci/drift-allow.json` lists it with a reason. No variable value
  is fetched: names come from Railway's `Environment.variables`, which has no value field,
  and `STEWARD_ENV` is checked through staging's `/health`.
- **No config-as-code for Railway** (`railway.json`): a file in the repo would then govern
  prod's deploys. Settings stay in Railway; the drift job watches them.

## The rules (STAGE-3)

- **Staging holds still while the fleet walks it.** The walk window is defined once: the repo
  variable `STAGING_WALK_WINDOW`, default `01:00-03:15 America/New_York` since STAGE-4 (wall clock, so DST
  needs no edit; `scripts/lib/stagingWindow.js`). Merges stay instant; there is no merge freeze.
- **Inside the window `deploy-staging` deploys nothing**: after the turnstile it asks
  `scripts/ci/staging-hold.js`, which writes "Holding the staging deploy until 3:15 AM ET so the
  overnight walk isn't interrupted" in the summary, marks the commit `staging/deploy` pending
  "Held until 3:15 AM ET (overnight walk)", and finishes. `staging-walk` is skipped. No job sleeps.
- **After the window `deploy-staging-release.yml`** (cron at both UTC offsets) re-runs
  `deploy-staging` for the LATEST held merge only (`pickRelease`): it marks that commit
  `staging/deploy` "Released …" first, so its hold step deploys, then the walk runs as usual.
  Older held merges are marked "Released with <sha>" and never deployed on their own. A newer
  merge already in its own deploy-staging is left to deploy itself. It reads main's runs back to staging's own
  commit, up to 100: runs that stepped aside (HOLD-1) can put dozens between a held merge and the newest one.
- **By hand**: Actions → deploy-staging-release → Run workflow with `force: true` releases now,
  inside the window too (Jonathan, rare). The hotfix lane is untouched: prod's jobs never ask the hold.
- **/ops's Ship card** lists the held merges under "Staging deploy held until 3:15 AM", read
  from the `staging/deploy` statuses on main's commits that staging lacks. A hold does not turn
  Ship off: staging itself is unchanged and walked.

## The rules (STAGE-4)

- **Staging takes every green merge until 1:00 AM ET and holds only from 1:00 to 3:15 AM.** Until
  13 Dec the hold began at 11:30 PM, and a build merged at 12:27 AM got one hour of fleet time.
- **Atlas is asked after the walk** (ATLAS-28): `staging/atlas`, shown on the Ship card. It does not turn Ship off; the walk does.
  Its own job (`staging-atlas`), because Ship is off while `staging-walk` runs on the version staging serves. Out of questions for the hour, it waits for the hour
  to turn and asks again. `success` and `failure` mean the answers were judged; `pending` is not judged yet and `error` is not
  judged (it couldn't ask, or staging had moved on to another commit). Never green unjudged, and the question limit isn't raised for it.
- **A walk counts only for the version it walked.** Since main's line got shorter (29 Dec) staging can move on before a walk gets its
  machine. When staging already serves a newer version, the walk steps out; when it moves on during a green walk, that green isn't
  kept. Both write `staging/walk` as `error`, never `success`, and the run isn't red (`scripts/ci/staging-moved.js`). A red walk stays red.
- **What lands mid-walk is named.** /ops's Ship card lists, under "Landed during the walk", every
  staging deploy between 11:30 PM and 7:30 AM ET on the latest night, with its time and the fleet
  file of every merge it carried. One source: the `staging/walk` statuses `deploy-staging` writes.
  "Live on staging" is the moment staging served the commit (`server/admin/shipLanded.js`).
- **The fleet re-checks it.** `docs/fleet/README.md` is the standing rule: read `/health` at every
  segment, run the new build's checks, and call an item fixed only if it failed on the old SHA and
  passes on the new one.

## The rules (SHIP-2)

- **The fleet's verdict reaches Ship by itself.** The fleet posts its report to prod's
  `POST /ops/walk-results` with the fleet key (`FLEET_WALK_KEY_SHA256` holds the key's SHA-256;
  unset, every post is a 401), or from a browser at `/fleet/report`. The key opens that route and
  nothing else (`tests/ship2-fleet-door.test.js` sweeps every route in the map).
- **One way a report lands:** `fleetVerdicts.record`, for the post and for "Import a walk report"
  alike: the `ops_imports` row the board reads, and one append-only `fleet_verdicts` row for the
  commit (UPDATE and DELETE refused by a trigger). The newest row for a commit is its verdict.
- **Ship asks before an unwalked ship.** With no verdict on staging's commit, or a FAIL, the press
  takes a one-line reason (10 to 300 characters), kept in `prod_ships.reason` and passed to
  ship.yml. PASS and PARTLY ship with one press. The hotfix lane is unchanged.

## For Muse: signing in to staging

Staging is `https://staging.stewardapp.dev`. Sign in as the walker and switch to Harborlight Youth Collective from the
menu under the organization's name ("The fleet: one sign-in, both orgs", below). Nobody signs in to Harborlight to walk it,
and no password is written here: staging's demo organizations take theirs from staging's own private setting (FIX-250).
Every person in Harborlight is made up. Walk Harborlight only: the CI walk
writes to its own org after each merge, so Harborlight's numbers stay where the last rebuild
left them (the seed prints them, and `SHAPE` and `DRIFTED` in `scripts/ci/seed-demo.js` say
what they should be). `/health` on the staging API says which commit you are walking. Mail
you trigger never leaves staging; it lands in `staging_mail_capture`. Card payments use
Stripe test cards (4242 4242 4242 4242). Name a staging walk report with `staging` in its file
name so `/ops` shows it as Muse's latest staging walk.

## The fleet: one sign-in, both orgs (FIX-92)

- **The fleet signs in once, as the walker, and switches.** The walker's account has a second seat, in Harborlight, as a
  viewer. To look at Harborlight: open the menu under the organization's name, press **Harborlight Youth Collective**, and
  switch back the same way. There is no second password, and nobody signs in to Harborlight to walk it.
- **From that seat nothing can be changed.** The server refuses every write by its method (`shared/viewOnly.js`), so a page
  that shows a button by mistake still changes nothing. Team, billing and connections are hidden from a viewer. The switch
  itself leaves one line in Harborlight's Recent changes, as any switch does.
- **Only the staging seed makes the seat** (`scripts/ops/stagingWalkerSeat.js`), on every run, so a re-seed keeps it. The
  seed refuses prod. `--walker-seat-only` adds the seat and touches nothing else.

## How to rebuild staging

`BASE=<staging API> railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging`
(`docs/needs-jonathan/STAGE-1.md` step 8).

- **The same name is not the same database.** Before any write, `staging-seed.js` (every flag), `seed-demo.js --staging` and
  `staging-trash-tidy.js --apply` prove the database they hold is the one that server uses (`assertSameDatabase` in
  `scripts/lib/prodGuard.js`): the server is asked to try a made-up sign-in, and its count must turn up in this database. It
  uses one of the 20 sign-ins an address may try in 15 minutes. A server with its sign-in limits off (`TEST_MODE`,
  `DISABLE_RATE_LIMIT`) can't be told, so it is refused. A new script that writes to staging's database calls it too.

- **To re-seed only the demo, add `--demo-only`.** The walk org is not touched. A full rebuild tears the walk org down and puts
  back what the walk needs (`scripts/ops/stagingWalkNeeds.js`): its Stripe test account, a gift dated last month, the page
  "Winter Drive", its practice campaign and its people (FIX-171). `--walk-needs-only` puts the first three back without rebuilding
  anything; the walk puts the campaign and the people back itself. It also leaves two open "Same gift?"
  questions on the API keys card for the fleet to answer; `--open-questions-only` adds just those. The rebuild of 23 Dec lost all three, and
  the walk went red on two good merges.

- **To open a made-up donor's own pages, run `staging-donor-links.js --staging` (FIX-274).** Testers never send email, so it leaves
  one-use links in a "Test links" note on up to ten made-up donors of org_stagewalk; `--late-plan` also makes one Past due test
  gift. It is run from Jonathan's Mac, by whoever is testing and not by Jonathan by hand, on a fresh copy at the commit staging
  serves, as `staging-trash-tidy.js` is. It refuses anything but staging, and the app never loads it. A browser stays signed in as that
  donor for 30 days, one donor at a time: to change donor, open another person's link or sign out. Nothing needs cleaning
  up: unused links end after 7 days, at the next run, or when that donor asks for a real one.

## The walk's people and the messy files (GATE-1, FIX-171)

- **The staging walk makes the people it checks as, after every merge** (FIX-171, `scripts/ops/stagingWalkPeople.js`; the
  seed calls the same functions). Signed in as `ci-walker@`, it invites them through the app's own invitation. On Team:
  **Walk Officer** (`officer@walk.staging.invalid`, staff, without Major Gifts) and **Walk Coordinator**
  (`coordinator@walk.staging.invalid`, volunteer coordinator). Both sign in with the Walk Account's password. Nobody sets a
  password for them, and `STAGING_WALK_OFFICER_PASSWORD` is read by nothing.
- **Change them if a check needs it; the next merge puts them back.** Major Gifts goes off and "Sees" goes to everyone.
  Somebody removed, or given another role, is followed by `officer-2@` or `coordinator-2@`, and so on to `-9@`, because a
  removed account can't be invited again. So is one whose password was changed or whose two-step sign-in was turned on. The
  walk's log says which address is in use. With all nine used up the walk fails and says to run a full rebuild, which starts
  again at the first.
- **To look at screens as one of them, use a separate browser window** (a Chrome profile is best). Signing in replaces the
  account you are in. **For a viewer,** switch to Harborlight, where the walker's seat only looks (FIX-92).
- **Step 8 never skips the people.** With no staff person or no coordinator it fails. As staff: the pipeline and the
  invoices refused, no Giving strength on the people list, the practice campaign opens, Home drawn clean. It reads
  whether an admin approves campaigns first (FIX-322) and never changes it: on, staff can't delete that campaign and one they
  ask to schedule stays a draft; off, they can schedule one, which the walk takes away. As the coordinator: donors, people, pipeline, campaigns and invoices
  refused, and a volunteer's window with no giving in it.
- **"Practice campaign, never sent" is always scheduled, for 6 January 2099** (`scripts/ops/stagingWalkNeeds.js`). Its date,
  the walk organization's donor mail and its automatic campaign emails (both off), and staging's own mail rule each keep it
  from going. Never switch either on for it. Moved, waiting for approval, sent or deleted, it is put back on the next merge,
  and a second open one with exactly that name is deleted.
- **A second organization to switch to is `org_stagefixtures`:** `walker@` is staff there and Walk Coordinator is a
  coordinator there (FIX-172). Trouble
  there is said and never turns the walk red, because only the fleet needs it. Never use Harborlight for this.
- **The walk organization signs an idle person out after 8 hours, not 1.**
- **The fleet's messy files** are `tests/fleet/fixtures/messy/` (made-up people, each file's key in its
  README). The seed checks each reads in org_stagewalk without a question; the walk imports
  `14-amounts-as-text.csv` and undoes it after every merge (step 7).

