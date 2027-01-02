# scripts/

ARCH-1 (1 Nov 2026) sorted this folder. Nothing new goes in the root (`scripts/ci/arch-check.js`
fails if it does).

| Folder | What lives there |
|---|---|
| `ops/` | What Jonathan runs by hand: prod checks, drills, read-only SQL, Stripe setup |
| `ci/` | What CI, the battery, a git hook or a test runs |
| `once/` | One-time scripts. Each is deleted after it has run on prod and Jonathan says so |
| `sql/` | Read-only SQL Jonathan pastes into a database console |
| `lib/`, `seed/`, `load/`, `nightly-ai/`, `demo-sites/`, `demo-assets/`, `fixtures/` | Shared helpers, the demo seed's parts, the load rig, the nightly AI eval, fixtures |

Superseded scripts live in `archive/` at the repo root (HOUSE-2, `archive/README.md`), out of every live check.
Deleted scripts are listed in `docs/architecture/scripts-removed.md`, with how to bring one back.

Every script that can write resolves its target through `scripts/lib/prodGuard.js`: it defaults
to the local scratch stack, and a remote `BASE` or `DATABASE_URL` also needs
`--i-know-this-is-prod`. `tests/script-guards.test.js` holds every script to that.

## For builders: the loop (CI-SPEED-1)

build → your new suite plus `npm run affected` (10 minutes at most) → push → CI gates → merge queue → merge.

- **`npm run affected`** (`ci/affected.js`) reads what changed against origin/main and picks the
  suites that cover it: the suite's own file first, then suites that require the file, name its
  path, call a route the change touches (read from the diff), or carry its name. It runs what
  fits in 600 s by CI's timings, strongest reason first and fastest first, on its own database
  and server.
- **First, whatever the ten minutes say (PIPE-2)**: every suite that reads a changed file by its path, and the quick ones
  that list its folder. When `client/` changed, the client is built, Home's bytes on a phone are measured (`perf-app`'s
  `PERF_LEG=first-look`, under a minute, the same limits as CI) and every page's requests are counted (`page-budget`).
  A long suite whose own file you changed (smoke-walk) runs last and takes nothing from the others' ten minutes.
  `PERF_LEG=first-look PERF_LIST=1` lists what Home downloads, biggest first.
- It prints what it ran, what it skipped and "CI will run the rest".
  `-- --dry-run` plans only; `-- --files a.js,b.js` plans for those files; `-- --budget 300`.
- **Heavy suites are CI's**: tenant-matrix, tenant-isolation, smoke-walk, every Playwright walk,
  the load suites and any suite over 240 s. They run locally only when you changed that suite's
  own file. A browser suite that runs gets the client built for the run's server and a preview
  the shard waits for. Without Playwright, client/node_modules, a build or a preview that
  answers, it is skipped with "CI will run it", never started half-ready (FLAKE-3).
- **Repeat a suite on CI** (`.github/workflows/repeat.yml`, FLAKE-3): `gh workflow run repeat.yml
  -f suites='["lag1"]' -f count=30` runs it 30 times on one shard and is red if any run was. A
  branch named `repeat/<anything>` runs the defaults. Not part of the gate.
- **No waiting on other tabs.** `affected` takes one of two machine slots (`ci/affected-slots.js`,
  one run per worktree), not the battery lock, and never waits more than two minutes. If it
  would, it says so and the answer is to push.
- **CI**: a new push to a PR cancels that PR's stale run; a push to main is never cancelled. The
  shards plan from timings that blend each run with the last (`ci/shard-report.js`), so one noisy
  run does not unbalance the next. node_modules and the Playwright browsers are cached on the
  lockfiles.
- **If CI fails on code you didn't touch**, rerun that job once. If it fails twice, stop and say so.

## For builders: how a PR merges (AUTOMERGE-1, QUEUE-1)

Brief templates say this. Open the PR and watch CI. Don't run `gh pr merge`: when the PR's own
checks pass, `automerge.yml` puts it in GitHub's merge queue, which tests it on top of main plus
every PR ahead of it and merges it if that is green too. **Don't merge main in to stay current**:
the queue does that job, and a hand update only restarts CI. Merge main in only for a real
conflict. If the queue takes a PR out (its queue run was red), `test` comments the merge report on
the PR naming the suite; fix it and push, and it rejoins on green. A draft or a PR labelled
`no-automerge` waits for a hand merge. If the queue is ever turned off, `keep-current.yml` goes back
to pulling main into auto-merge PRs one at a time, oldest first (with the queue on it does nothing).
After it merges, do what you did before: record both SHAs, confirm the deploy, run `npm run status`
once, and clean up. If CI fails on code you didn't touch, rerun that job once. If it fails again,
stop and say so. Never `--admin`. Until `AUTOMERGE_TOKEN` is set
(`docs/needs-jonathan/AUTOMERGE-1.md`), both workflows say "merge by hand", so Jonathan merges.

## Waiting on Jonathan now (FIX-58)

| Script | What it does | Command |
|---|---|---|
| `sql/theme-fallback-rows.sql` | READ-ONLY. Counts the stored theme files whose S3 upload failed and whose bytes sit in Postgres (`/health` `themeAssets.dbFallbackRows`), per org | `psql "$DATABASE_URL" -f scripts/sql/theme-fallback-rows.sql` |
| `ops/move-theme-assets-to-s3.js` | Moves those files into S3 (put, read back, compare, then switch the row). Dry run by default | `DATABASE_URL=… PORTAL_ASSETS_S3_ENDPOINT=… PORTAL_ASSETS_S3_KEY=… PORTAL_ASSETS_S3_SECRET=… PORTAL_ASSETS_S3_BUCKET=… node scripts/ops/move-theme-assets-to-s3.js` then the same with `--apply --i-know-this-is-prod` |

## What Jonathan runs (`ops/`)

Read-only SQL (paste into a console or `psql "$DATABASE_URL" -f <file>`):

| Script | What it does |
|---|---|
| `ops/auto-mail-switches-readonly.sql` | No automatic donor mail went out past a switch that is off (last 25 hours) |
| `ops/cross-org-import-readonly.sql` | No customer holds rows from a file previewed in another org |
| `ops/safeedit1-empty-households-readonly.sql` | Households left with no live member from before SAFE-EDIT-1 (a household now goes to the trash with its last member), per org: the dry run REPAIR-1 applies |
| `ops/import-receipts-readonly.sql` | Every import receipt foots against its gifts, to the cent |
| `ops/import5-pledges-from-import-day-readonly.sql` | Pledges that were due from the day of their import (IMPORT-5) |
| `ops/types1-census-readonly.js` | Rows stored before TYPES-1 that break its type rules (a date that is text, a soft credit or pledge as a gift, a refund or payment pointing at nothing), and sheet imports whose refunds were set aside, per org. READ ONLY, no --apply |
| `ops/fix97-unfinished-gifts-readonly.js` | Gifts saved and never finished: no ledger or timeline line, an open pledge they cover, no receipt, no ticket or membership, per org (FIX-97; `--org`). READ ONLY, no --apply |
| `ops/list-vs-home-readonly.sql` | The Donors list and Home count the same people |
| `ops/touch1-calls-that-were-notes-readonly.js` | Touches logged as a call whose words say a note, card, gift or text (TOUCH-1; `--org=`), for her to change in the app |
| `ops/stale-deletions-readonly.sql` | People live again but still named by an open deletion record |
| `sql/queue-status.sql` | DEPLOY-1: the queue's waiting and running jobs by type, org and age; running jobs past their heartbeat or lease; waiting jobs by type |
| `sql/big-orgs.sql` | The largest orgs by rows, for scale planning |
| `sql/rls-status.sql` | SECURE-3: every public table has row-level security on (not forced) and the deny policy, and nothing is granted to anon, authenticated or service_role. Every section should be empty. psql only (`\echo`); Jonathan runs it, never a builder |

Node scripts:

| Script | What it does | Command |
|---|---|---|
| `ops/restore-drill.js` | SECURE-3: the restore drill (docs/security/restore-steps.md). Read-only SQL on a restored copy, then a scratch backend against it, the smoke and the truth check, counts only. Dry run by default; refuses prod. Jonathan only, against a `steward-restore-` project | `node scripts/ops/restore-drill.js` (dry run), then `RESTORE_DATABASE_URL=… node scripts/ops/restore-drill.js --run --project steward-restore-… --i-am-jonathan` |
| `ops/fix205-doubled-refunds-readonly.js` | FIX-205: refunds that may be written down twice, by organization id: counts of gifts to look at, never a name or an amount; `--ids` adds the gift ids. READ ONLY, no --apply | `DATABASE_URL=… node scripts/ops/fix205-doubled-refunds-readonly.js` |
| `ops/fix207-disputes-readonly.js` | FIX-207: gifts a card dispute may have left wrong, by organization id: counts of gifts to look at, never a name or an amount; `--ids` adds the gift ids and Stripe's dispute ids. READ ONLY, no --apply | `DATABASE_URL=… node scripts/ops/fix207-disputes-readonly.js` |
| `ops/queue-requeue.js` | DEPLOY-1: gives back running jobs whose lease ran out and stops jobs no worker can run ("No handler for job X"). Dry run by default; `--org=<id>` for one org. Never at deploy | `DATABASE_URL=… node scripts/ops/queue-requeue.js`, then the same with `--apply --i-know-this-is-prod` |
| `ops/fix137-marks-lost-in-merges.js` | FIX-137: merges that lost a do not call or a never send automatic email, counted by organization and mark. Read only by default; `--org=<id>` for one org. Never at deploy | `DATABASE_URL=… node scripts/ops/fix137-marks-lost-in-merges.js`, then the same with `--apply --i-know-this-is-prod` |
| `ops/fix146-unsubscribed-then-moved.js` | FIX-146: people who unsubscribed by the link before it marked the person, counted by organization: still at that address, or at another now. Read only by default; `--org=<id>` for one org. Never at deploy | `DATABASE_URL=… node scripts/ops/fix146-unsubscribed-then-moved.js`, then the same with `--apply [--moved] --i-know-this-is-prod` |
| `ops/fix318-hand-back.js` | FIX-318: open next steps and tasks still in the name of somebody who left the team, counted by organization. Read only by default; `--org=<id>` for one org. Never at deploy | `DATABASE_URL=… node scripts/ops/fix318-hand-back.js`, then the same with `--apply --i-know-this-is-prod` |
| `ops/fix179-split-couples.js` | FIX-179: couples Data health split into two people whose second person is missing a mark the first has, counted by organization and mark, with the ones set since the split apart. Read only by default; `--org=<id>` for one org. Never at deploy | `DATABASE_URL=… node scripts/ops/fix179-split-couples.js`, then the same with `--apply --i-know-this-is-prod` |
| `ops/fix163-doubled-import-gifts-readonly.js` | FIX-163: imports that hold more gifts than their file brought in, and "Two gifts" answers given before the fix. Ids and counts. READ ONLY, no --apply | `DATABASE_URL=… node scripts/ops/fix163-doubled-import-gifts-readonly.js` |
| `ops/fix237-said-not-imported-readonly.js` | FIX-237: spreadsheets Steward called "Not imported" though they are in. Ids, dates and counts. READ ONLY, no --apply | `DATABASE_URL=… node scripts/ops/fix237-said-not-imported-readonly.js` |
| `ops/fix204-evening-gifts-readonly.js` | FIX-204: gifts from a connected company saved a day out, by organization: how many, the dollars, which are in the wrong month or year, and which of those are on a receipt or a statement. Asks each company again; ids, counts and dollars. READ ONLY, no --apply | `DATABASE_URL=… STEWARD_CREDENTIAL_KEY=… node scripts/ops/fix204-evening-gifts-readonly.js` |
| `ops/fix222-moved-times-readonly.js` | FIX-222: saves that moved a campaign email's send time by exactly the hours between two time zones, by organization: ids, times and whether it is still to go. A question for the org, not proof. READ ONLY, no --apply | `DATABASE_URL=… node scripts/ops/fix222-moved-times-readonly.js [--org <id>]` |
| `ops/fix277-unfilled-readonly.js` | FIX-277: letters, templates, receipt messages, campaigns, sequence steps and drafts already saved with a field nobody filled, by organization id: counts only, never the words. READ ONLY, no --apply | `DATABASE_URL=… node scripts/ops/fix277-unfilled-readonly.js` |
| `ops/fix210-file-gifts-readonly.js` | FIX-210: gifts from imported files that could be saved a day late, by organization and import: from files that give UTC, on the first of a month, and each one on January 1 with its row. Ids, counts and dollars. READ ONLY, no --apply | `DATABASE_URL=… node scripts/ops/fix210-file-gifts-readonly.js` |
| `ops/check-webhook-subscriptions.js` | READ-ONLY. Compares the Stripe webhook subscriptions with the events the code handles | `node scripts/ops/check-webhook-subscriptions.js` |
| `ops/board-import-walk.js` | DEVBOARD-1: reads a walk report (Muse's markdown: one PASS / FAIL / SKIP per table row or list line, with a check id like `Prof4`) into `ops/board.json`. A FAIL is an open item `W-<MMDD>-<check>`, a PASS verifies it, a fixed check that fails again is reopened. Dry run by default; no database, no network | `node scripts/ops/board-import-walk.js ~/walks/walk-2026-11-06.md`, then the same with `--write`, and commit the board on a branch |
| `ops/staging-seed.js` | STAGE-1: rebuilds STAGING's data (the demo, the walk org, the real-shaped fixtures, all made-up people), then scans for real names and stops on any. Writes only where /health says env staging; the same result every run. The walk org has two accounts with STAGING_WALK_PASSWORD: walker@ (the fleet) and ci-walker@ (CI's staging-walk), each with its own rate limit; `--ci-walker-only` adds just the CI one, rebuilding nothing | `BASE=<staging API> railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging` |
| `ops/staging-donor-links.js` | FIX-274: leaves one-use test links to the donor portal and Your page in a "Test links" note on made-up donors of org_stagewalk, for testers who never send email. Good for 7 days; a second run ends the unused ones. `--late-plan` first makes one Past due monthly gift in Stripe's TEST mode when there is none; `--person <id>` adds one donor. Prints counts only, and refuses anything that isn't staging | `railway run --environment staging --service web -- node scripts/ops/staging-donor-links.js --staging` |
| `ops/stagingLatePlan.js` | FIX-274: the `--late-plan` half of the row above. A module, not a command | (called by staging-donor-links.js) |
| `ops/board.js` | DEVBOARD-1: the board by hand. `add` a customer or follow-up item, `assign` an item to a build, `close <BRIEF> <report.md>` moves the report's `Closes: W-…, C-…` items to fixed (run on the build's branch, so the merge carries it). Dry run unless `--write` | `node scripts/ops/board.js close PEOPLE-2 .claude/reports/PEOPLE-2.md --write` |
| `ops/verify-paypal.js` | READ-ONLY. One PayPal token, then a transaction search; counts only | `railway run node scripts/ops/verify-paypal.js --i-know-this-is-prod` |
| `ops/consistency-audit.js` | READ-ONLY cross-surface consistency audit (also `npm run test:audit`) | `node scripts/ops/consistency-audit.js` |
| `ops/landing-prod-verify.js` | The marketing site's prod honesty and quality check | `node scripts/ops/landing-prod-verify.js` |
| `ops/stripe-live-prices.js` | Creates the record-band prices in Stripe (test first; live needs `--live`) | `STRIPE_BILLING_SECRET_KEY=… node scripts/ops/stripe-live-prices.js` |
| `ops/gifts1-grant-received.js` | GIFTS-1: every grant whose typed Received differs from its recorded payments; `--apply` writes one payment gift per grant for the difference (from the funder, on the award, dated the award date, "from typed Received") through recordGift. A second run writes nothing | `railway run -- node scripts/ops/gifts1-grant-received.js`, then the same with `--apply --i-know-this-is-prod` |
| `ops/money4-grant-awards.js` | MONEY-4: grants at an award stage with no award row; `--apply` records the award (a pledge on the funder, the awarded amount, else the requested amount) and turns typed Received into its first payment through recordGift. A second run writes nothing | `railway run -- node scripts/ops/money4-grant-awards.js`, then the same with `--apply --i-know-this-is-prod` |
| `ops/money4-ein-copies.js` | MONEY-4: orgs whose giving-page EIN copy differed from Settings → Tax Receipts (the one EIN now). Reads only | `railway run -- node scripts/ops/money4-ein-copies.js` |
| `ops/mopup1-award-stamps.js` | MOPUP-1: the old whole-award income rows (source='grant', no gift_id) that count a grant's money twice once its payments are recorded. Dry run lists each org's id, count and total; `--apply` removes them (an award is a pledge, and a pledge writes nothing to the ledger), one audit row per org holding the rows; `--undo=<audit id>` puts them back. A second run changes nothing | `railway run -- node scripts/ops/mopup1-award-stamps.js`, then the same with `--apply --i-know-this-is-prod` |
| `ci/seed-demo.js` | The demo seed: drops and recreates only `org_b72demo` (Harborlight). Scratch by default; the prod form needs the prod BASE (identity check) and the flag, and still touches only that org. Never at deploy | `node scripts/ci/seed-demo.js` (scratch); prod: `DATABASE_URL=<prod> BASE=https://nonprofit-erp-production.up.railway.app node scripts/ci/seed-demo.js --i-know-this-is-prod` (Jonathan) |
| `ops/demo-logins.js` | FIX-250: a private password for four demo sign-ins, ending the keys and unanswered invitations made with them. Looks only by default; counts, never names | `node scripts/ops/demo-logins.js`, then `--apply --i-know-this-is-prod` on Jonathan's yes |
| `ops/numbers1-campaign-window.js` | Moves gifts credited outside their campaign's dates to no campaign. Dry run by default | `node scripts/ops/numbers1-campaign-window.js --org <id>` then `--apply` |
| `ops/sends1-off-audit.js` | SENDS-1: lists orgs (ids and counts) with an email type on while their email is off, and sequences Active with an empty step or no trigger; `--apply` sets those sequences Paused, one audit row per org | `DATABASE_URL=… node scripts/ops/sends1-off-audit.js`, then the same with `--apply --i-know-this-is-prod` |
| `ops/seal-synced-mail.js` | SECURE-3. Seals synced email bodies and attachments stored before sealing, and rewraps rows under a rotated mail key. Counts only, never content. Dry run by default; never at deploy | `DATABASE_URL=… STEWARD_CREDENTIAL_KEY=… node scripts/ops/seal-synced-mail.js` then the same with `--apply --i-know-this-is-prod` (add `PORTAL_ASSETS_S3_*` when S3 is in use; `STEWARD_MAIL_KEYS` while rotating) |
| `ops/restore-asset.js` | Brings back a soft-deleted portal asset and its pointer | `node scripts/ops/restore-asset.js list <orgId>` / `restore <pa_id> [--repoint]` |
| `ops/load-irs-ein-registry.js` | Loads the IRS Pub 78 list into `ein_registry` | `node scripts/ops/load-irs-ein-registry.js <pub78.txt \| --url>` |
| `ops/build58-stripe-drill.js` | Boundary drills against real Stripe test mode, on a scratch server | see its header |
| `ops/build76-drift-drill.js` | Drift against real Stripe test mode (docs/drift/README.md) | see its header |
| `ops/build95-cheque-drill.js` | Reads cheque images with the real model | `ANTHROPIC_API_KEY=… node scripts/ops/build95-cheque-drill.js <image> …` |
| `ops/build99-brief-drill.js` | The prospect-brief drill with the real model, on a local stack | `ANTHROPIC_API_KEY=… BASE=… EMAIL=… PASSWORD=… DONOR=<id> node scripts/ops/build99-brief-drill.js` |
| `ops/build99-walk.js` | The major-gifts walk on a local stack | `BASE=http://localhost:5661 EMAIL=… PASSWORD=… node scripts/ops/build99-walk.js` |
| `ops/build75-route-inventory.js` | Builds the route inventory into `.generated/` (scratch stack only) | `node scripts/ops/build75-route-inventory.js` |
| `ops/build-local-dist.sh` | Builds `client/dist` for the local stack | `API=http://localhost:5601 bash scripts/ops/build-local-dist.sh` |
| `ops/import-walk.js` | The FIX-55 import walk on the real-shaped files (the walk every build ends with) | `node scripts/ops/import-walk.js <screenshot dir>` |
| `ops/sweep2-walk-org.js` | A fresh local org with the three real-shaped files imported, for a walk | `BASE=http://localhost:5821 DATABASE_URL=… node scripts/ops/sweep2-walk-org.js` |
| `ops/screenshot-matrix.js` | Layout screenshots and deep-link checks on the built client | see its header |
| `ops/topbar-verify.js` | Top-bar search check on the built client | see its header |
| `ops/seed-loadtest.js` | A 25,000-donor org on the local database, for load tests | `DATABASE_URL=postgresql://steward@localhost:5544/steward_loadtest node scripts/ops/seed-loadtest.js` |
| `ops/integrity1-find-vanished.js` | People an import's undo trashed who were here before that import (INTEGRITY-1). Dry run by default: org ids and counts | `DATABASE_URL=… node scripts/ops/integrity1-find-vanished.js`, then `--apply --i-know-this-is-prod`; `--undo=<audit id>` reverses |
| `ops/integrity1-duplicate-invites.js` | Revokes all but the newest pending invite per address so the unique index can build (INTEGRITY-1). Dry run by default | `DATABASE_URL=… node scripts/ops/integrity1-duplicate-invites.js`, then `--apply --i-know-this-is-prod`; `--undo=<audit id>` reverses |
| `ops/flows8-stock-alts.js` | Pages that still carry the two old stock-photo alt sentences (FLOWS-8, W-1112-Fundraising-35X). A dry run: it lists and writes nothing; skips org_b72demo and org_creo | `DATABASE_URL=… node scripts/ops/flows8-stock-alts.js` |
| `ops/org1-settings.js` | Run BEFORE shipping ORG-1: says whether org_creo and the walk org keep their background work now that no org is kept by id, and whether the demos carry Kind = Demo. Dry run by default; `--apply` turns the switch on for `org_stagewalk` only |
| `ops/thread4-walk-kind.js` | THREAD-4: sets staging's walk org (`org_stagewalk`) to Kind Fixture, so no morning email goes from it. Dry run by default; `--apply` writes that one org and one audit row |
| `ops/honest4-repair.js` | Open quiet-connection tasks whose title counts days, retitled to the day they went quiet; status-page checks marked "unknown" where no real connection was measured (HONEST-4). Dry run by default; skips org_creo | `DATABASE_URL=… node scripts/ops/honest4-repair.js`, then `--apply --i-know-this-is-prod` |
| `ops/honest8-repair.js` | Status-page checks for "Stripe gift sync" and "Other connection syncs" stored "unknown" after the check passed (the 14-day quiet rule HONEST-8 retired) read "up" with the new sentence, so /status stops reading "Silent" over syncs that ran. Dry run by default; no org row is touched | `DATABASE_URL=… node scripts/ops/honest8-repair.js`, then `--apply --i-know-this-is-prod` |
| `ops/flows10-stopped-steps.js` | Journey steps a single-person Stop left reading Done, and steps still pending under a stopped journey (FLOWS-10, W-1113-Fundraising-29X). A dry run, SELECTs only. |
| `ops/flows10-demo-ein.js` | Sets org_b72demo's made-up EIN (shared/demoEin.js) while it is the 00-0000000 placeholder (FLOWS-10, Area 5 Check 17). Dry run by default; `--apply` through writerDbUrl, a remote target must answer env "staging". |
| `ops/flows10-demo-alts.js` | The demo's chapel photo whose alt described another picture (FLOWS-10, W-1112-Fundraising-35X). Dry run by default; `--apply` changes alt text only, in org_b72demo only, through writerDbUrl, and a remote target must answer env "staging". |
| `ops/flows15-old-rows.js` | Saved Atlas answers whose list count is a money value, and unsent campaigns that now leave never-givers out (FLOWS-15, W-1116-Atlas-01X, W-1114-Fundraising-17). Read only, no `--apply`. |
| `ops/flows15-demo-first-gift.js` | Puts the demo's first-gift version on Harborlight's Year-end appeal (FLOWS-15, W-1114-Fundraising-17). `org_b72demo` only; dry run unless `--apply`, staging or loopback only. |
| `ops/flows12-erased-links.js` | Erased people still linked to a household or an officer (FLOWS-12, W-1114-Finance-29X). Read only, no `--apply`: every picker and portfolio count already reads past them; it lists the rows for REPAIR-1. |
| `ops/numbers11-stale-moves.js` | Open thank-you drafts that thank "your gift of <the day's sum>" when the day held two or more gifts, this week's Home five rows from before NUMBERS-11, and stored Insights answers that rebuild on their next read (NUMBERS-11 item 2). Dry run by default | `DATABASE_URL=… node scripts/ops/numbers11-stale-moves.js`, then `--org <org id> --apply --i-know-this-is-prod` |

`ci/builder-access-check.js` (SECURE-3) is run by the battery (`tests/script-guards.test.js`): it fails if
this environment holds a Railway token, a Supabase secret or a remote postgres URL, and warns about
the machine's own Railway login and MCP (docs/security/builder-access.md). `node scripts/ci/builder-access-check.js`
runs it by hand.

The commands most builds use are `npm run status` (`ci/status.js`, prod smoke after a deploy),
`node scripts/ci/tdz-scan.js` and `node scripts/ci/arch-check.js`.

## One-time, waiting to run (`once/`)

- `numbers3-recompute-totals.js` (NUMBERS-3): brings every person's stored first and last gift up to the one
  rule. Dry run: `DATABASE_URL=… node scripts/once/numbers3-recompute-totals.js`; then
  `… --apply --i-know-this-is-prod`. Delete it once it has run on prod.

## One-time, not yet proven run (`once/`)

These change data or read prod, and ARCH-1 could not find a record (HISTORY or a decision) that
each has run on prod. Jonathan decides: if it has run, or never needs to, delete it.

`build59-install-demo-images.js`, `build72-cents-audit.js`, `build73-cents-audit.js`,
`build75-phase0-audit.js`, `build89-demo-seed.js`, `ckrh-provision.js`,
`demo-real-people-check.js`, `fix-build54-demo-photos.js`, `fix-demo-finance-ledger.js`,
`migrate-build51-theme-assets.js`, `migrate-build51b-impact-photos.js`,
`migrate-plans-core-team.js`, `seed-build45-asks.js`, `seed-build45-portal-demo.js`,
`seed-build50-demo.js`, `seed-build54-demo.js`, `seed-build86-vocabulary.js`,
`seed-creo-goals.js`, `seed-fundraising-demo.js`.
