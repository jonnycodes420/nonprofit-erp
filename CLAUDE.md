# Steward — Nonprofit ERP SaaS

**Read `docs/architecture/ARCHITECTURE.md` before writing code. Where it and a brief disagree, ask; don't guess.**
**How every build runs (invariant first, fleet verifies, Jonathan ships): `docs/architecture/HOW-WE-BUILD.md`. Steward's sentences: `docs/INVARIANTS.md`.**

Every session reads this file on every turn. Keep it short: **200 lines at most**, enforced by
`tests/claude-md.test.js`. Rules for one area live in `docs/decisions/`. The story of how
each rule was learned lives in `docs/history/`, one file per brief.

## What Steward is

A retention and stewardship CRM for small nonprofits. It notices patterns in donor data and
drafts or suggests the next move, and a human always reviews and sends. It started as an
11-tab ERP. The rail is five labelled groups with Settings pinned below them, and each person
can hide or reorder within a group (NAV-1); the shape is `client/src/lib/navGroups.js`. There is
no Agent page: Atlas, the one helper, opens over every page (AGENT-5, `shared/atlas.js`).
Dashboards folded into Reports and Donor Portal is hidden from the CRM: hidden, never deleted.

- Frontend: React 18 + Vite, deployed on Vercel. Backend: Node + Express (`server.js`,
  `db.js`, `routes/`, `server/<domain>/`, `shared/`), deployed on Railway. Database: PostgreSQL.
- Email through Resend. Donations through Stripe Connect Express. Platform billing is a
  separate Stripe client. AI through the Anthropic SDK: Atlas is the one conversational agent; everything else stays a narrow task.
- App: https://www.stewardapp.dev · API: https://nonprofit-erp-production.up.railway.app
- Repo: github.com/jonnycodes420/nonprofit-erp · the demo is Harborlight Youth Collective,
  director@harborlight.demo (`org_b72demo`), seeded only by `scripts/ci/seed-demo.js`
- What is live: `GET /health` → `buildSha` (backend) and `<meta name="build-sha">` on
  www.stewardapp.dev (frontend). Never guess from route probes.
- Only what physically needs Jonathan (a credential, a payment, a signature, a real
  customer's file) goes in `docs/needs-jonathan/<BRIEF>.md` (the brief's own file), one line
  each. Decide everything else.
  Never create a `BLOCKED-*.md`.

## How Steward is built

Most donor software answers what happened; Steward answers why it happened and what to do next.
Every future build is checked against this (WHY-1, `docs/decisions/why.md`).
- Every screen ends in a decision: a name, a reason and a step.
- Every reason is a computed fact that opens its rows. Steward never states a cause it can't show.
- Rank the reasons by dollars and say which matters most. The step is taken by a person.
- Say plainly what the data can't see.
- AI writes the sentence, never the facts, and goes through the AI switch. With AI off, the same
  answer shows in template sentences.

## Standing rules

- **The line that is never crossed: agents read, draft and propose. A human signs anything
  that moves money or reaches a donor.** For donor mail the rule is exactly this and no
  further: _she wrote every word, she turned it on, and each send is hers._ The transactional
  exceptions (receipts, dunning, recurring confirmations) don't grow without a human decision.
- **The actor on every write.** Every insert into an actor table stamps `created_by` /
  `created_by_name`: a user id, or a `system:<path>` identity. Never null on a new write.
- **One gift path.** A gift is written by `recordGift` (server.js). The bulk writers that
  predate it (the two import routes for gifts older than 30 days, sample data, one webhook
  branch) are the only exceptions. Add no new ones. After any write to a person, call the
  one after-change step (`afterChange.js`, LIVE-1).
- **One audit write.** Every change is recorded by `middleware/auditTrail.js`, mounted above
  every router. A route never writes an audit row; it may improve the one being written
  (`req.audit.*`). Audit rows are append-only to the application, enforced by a trigger. A new
  route is logged by default: do not add an audit call to one.
- **One person record.** Donors, organisations and non-donor people are rows in `donors`
  (`person_types`), with one timeline. Never fork a second table or profile for a kind of person.
- **Every number has a sentence.** A number on a screen, report or PDF comes with the one
  sentence that defines it. When two surfaces show the same number, it's computed once.
- **Every number opens.** A figure is a `<Figure>` with a `source`, and clicking it shows the rows
  behind it, footing to the cent (`server/figures/`). See `docs/decisions/home-and-reports.md`.
- **A GET never changes state.** Every link in an email must survive GET and HEAD with zero
  writes. A change of state takes a POST from a page the person sees.
- **The donor profile always has the right rail, on a contrasting ground to the main column. No build removes it.** A redesign may move what is IN the rail; it may not delete the rail (`tests/hotfix1-profile.test.js` at 1440).
- **Four colours reach a screen:** ink `#0F1A12`, white `#FFFFFF` (cream `#F0EDE6` is its
  shade), emerald `#0D5C3A` (the one action colour), brass `#C9A84C`. Overdue is brass,
  not red. Red is only for a destructive confirm.
- Dark mode (APPEAR-1): warm black ground, espresso surfaces, brass for selection (the logo is cream, never brass); emerald stays the one action colour. No tint of emerald reaches a screen: selected is cream or espresso with brass; status is emerald, brass, brown or white. Tokens: `docs/decisions/design-system.md`.
- **Photos:** Home shows the org's own photo. No other screen gets a photo header unless Jonathan approved a mockup of that exact screen. Pages, emails and templates a donor sees always carry a real photo. (HUB-1: the second photo or colour change that reached screens without a mockup.)
- **The TDZ rule.** A module-scope or component-scope `const` is declared above every line
  that reads it. Shared consts go in one block under the imports. Run `scripts/ci/tdz-scan.js`.
- **Seven classes of bug are designed out**, each with its rule, guard and owner in `ARCHITECTURE.md` ("Classes of bug we design out"); a brief names its class, and a fixed fleet FAIL adds `tests/fleet/<ID>.test.js`.
- **A guard must be proven able to fail.** State what would make it fail, then plant that
  defect and watch it go red before you trust the green.
- **At most ONE new test per build, and only if it guards money, donor data, email or
  security.** Screens are covered by `tests/smoke-walk.test.js`, which opens every tab and
  every donor-profile tab and fails on a blank screen, an error boundary, a 5xx or a console
  error. Copy, layout and per-screen numbers are reviewed by eye, not pinned. CHORE-2 retired
  238 suites on this rule (`docs/tests-retired.md` says how to bring one back).
- **No fix merges without a test that fails before it and passes after.** Plant the defect (or
  run the test against main), see red, then fix and see green, and say so in the PR. A fix's
  test may extend an existing suite; it does not count against the one-new-test limit. (HARDEN-1)
- **Any change to import, delete, undo, merge or sending must pass tests/real-shaped.test.js and
  the truth check (HARDEN-1 item 3) before it merges.** The truth check is `assertSurfacesAgree`
  in `tests/lib/surfacesAgree.js`. (HARDEN-1)
- **The loop: build → your new suite plus `npm run affected` (≤10 min) → push → CI gates →
  merge queue → merge.** No local full battery. `affected` maps your diff to the suites that cover it,
  runs what fits in ten minutes in one of two machine slots (never the battery lock, never a
  wait past two minutes), and leaves tenant-matrix, smoke-walk, the browser walks and load to
  CI (CI-SPEED-1, `scripts/README.md`). CI's eight shards are the gate, and green means every
  suite passed on its first run (SIGNAL-1): a pass on the retry, or on a re-run of the job, is
  still red. A red suite your change didn't touch is fixed, or quarantined in
  `tests/quarantine.json` with its cause and a date. If **main is red for the same reason**,
  fix main in a small separate PR labelled `main-fix`, then keep going. Stop and ask only when the fix needs a repo setting, a secret
  or a prod change (PIPE-1).
- **Never email a prospect, and never create calendar events.** Tests send to the local
  Resend sink. Addresses in `mailBlock.js` are never mailed, from
  any org, and only Jonathan edits that list.
- **The demo is its own org.** Only `scripts/ci/seed-demo.js` writes `org_b72demo`; no suite logs
  in to it or names it. `org_creo` is the boot-seed fixture org with a fabricated legal
  identity: never write to it on prod, and a real CREO onboards as a fresh org.
- **Never kill processes by name or pattern** (no `pkill -f`, no `killall`). Stop only the PIDs
  you started; another session's server or watcher may share the name.
- **Separate database per worktree.** Each worktree gets its own database on the scratch
  Postgres (:5544) and its own port block. Never share a database or a suite-log folder with
  another session. Pass `SUITE_LOG_DIR=/tmp/steward-suite-logs-<tag>`.
- **Speed comes out of the paperwork, never out of the evidence.** Keep test families small,
  take screenshots only when a walk found a defect, run independent parts in parallel
  worktrees, and run prod smoke once per push.
- **A build is small: one theme, six items at most.** Something found mid-build that is not
  one of them goes in the next build's brief, not this one. Walk prod only when a screen
  changed; re-seed the demo only when the seed changed; one short handoff and one report at
  the end, not a document per part. None of this loosens what protects money, donors or
  production: the actor stamp, one gift path, the mail rules, the prod-write guard and the
  deploy gate are unchanged and are not what a build is allowed to go faster through.
- **A brief may exceed the six-item cap or the one-new-test rule when it says so. The brief wins.**
- **Every build that changes a screen ends with a walk:** drive the changed flow in a browser on the real-shaped files, screenshot each step, and check every number and sentence on screen against what actually happened. Report anything that reads wrong, even when the data is right.
- **Every build adds one What's new file.** `docs/changelog/YYYY-MM-DD-build.md`: date, title,
  product, then two or three plain sentences for a customer (format in `docs/changelog/README.md`).
  The public page and the in-app panel read only these files, never commit messages.
- **The two-strikes rule for this file.** A new line goes into CLAUDE.md only when the same
  mistake has happened twice. Anything else goes into the decisions file for its area, or
  into history. A build's entry is its own new file, `docs/history/<BRIEF>.md`: add a file,
  never edit another brief's.

## How to run things

- **Scratch Postgres + boot recipe:** `tests/README.md` (setup) and the header of
  `tests/run-all.sh` (the full server env, including `CORS_ORIGIN=http://localhost:4173`,
  which the browser legs need). Create your worktree's own database first:
  `createdb -h localhost -p 5544 -U steward steward_<tag>`, then boot with
  `DATABASE_URL=postgresql://steward@localhost:5544/steward_<tag>` and the env from the header.
  The first boot builds the schema and demo seed.
- **Client dist for the browser legs:** `bash scripts/ops/build-local-dist.sh`, then
  `API=http://localhost:5601 PORT=4173 node scripts/ci/local-preview.js`. Never a bare
  `npx vite build`, because it skips the brand guard. Rebuild after any client edit.
- **The battery (CI's; locally only when Jonathan asks):** `SUITE_LOG_DIR=/tmp/steward-suite-logs-<tag> bash tests/run-all.sh`
  (= `npm test`). It SHARDS three ways by default — each shard builds its own database
  (`steward_<worktree>_shard_<n>`), boots its own server on a port block it claims, and the
  run prints one summary. Two tabs can run batteries side by side: the names, ports and logs
  come from the worktree folder, and a run drops only its own databases. `SHARDS=1` is the serial run against an already-booted `$BASE`; `SHARDS=n` to
  change the width. Balance comes from `.generated/suite-timings.json` (git-ignored), which the run refreshes.
  CI plans once and runs eight shards as parallel jobs, two suites at once in each (`SHARDS=8 SHARD_LANES=2` here is the same plan); the
  job named `test` is the one gate: a dead shard, a suite not run exactly once, a drop in a pass count.
- **The tenant battery:** `node tests/tenant-matrix.test.js` (boots server.js in-process on
  :5697) and `node tests/tenant-isolation.test.js`. The route inventory is generated into
  `.generated/` on each run, never committed.
- **TDZ scan:** `node scripts/ci/tdz-scan.js [file|dir]`. Self-references exit 1. `--all` adds
  the noisy reads-above list.
- **Deploys go through GitHub Actions only.** Pushing to main runs CI (`.github/workflows/ci.yml`),
  and green tests deploy Railway and Vercel with a SHA-verified health poll. Git auto-deploy is
  off on both sides, and it stays off. Read CI after every push. Break-glass steps are in
  `docs/decisions/tests-and-ci.md`.
- **Staging first (STAGE-1).** Once the repo variable `STAGING_ENABLED` is `true`, a merge deploys
  to staging and is walked there, and prod moves only when Jonathan presses Ship on `/ops`. Then a
  build is done when it is live on staging (web, worker and frontend on its commit, `staging/walk`
  green), not on prod; "confirm web and worker deployed" means on staging. A hotfix skips staging
  only with the `hotfix` label and a `Hotfix reason:` line in the PR. `docs/decisions/staging.md`.
- **Prod smoke:** `node scripts/ci/status.js` (= `npm run status`), once, after the push that
  deploys. It includes the AI smoke (`scripts/ci/prod-ai-smoke.js`), which CI also runs after deploy.
- **Git:** work on a branch in your own worktree. Never push a branch that sits on another
  session's unpushed commits. Merge to main only on Jonathan's word.

## Where to look

Read the decisions file before you touch its area. Each one opens with "Read this when you
touch …", then the rules, then the reference sections moved from the old CLAUDE.md.

- `docs/decisions/house.md` — the decisions that hold everywhere: soft credits, the weekly email, one fiscal year, the monolith, no org-specific code, tests set their clock.
- `docs/decisions/money-and-gifts.md` — gifts, `recordGift`, funds, attribution, ledger, soft credits, cheques, giving sources.
- `docs/decisions/imports.md` — file import, shape detection, the mapper, money/date parsing, dedupe, exports.
- `docs/decisions/mail-and-notifications.md` — every send: Resend, `donorMailDecision`, the mail block, appeals, sequences, notifications.
- `docs/decisions/recurring-and-stripe.md` — Stripe Connect, the donation webhook, recurring gifts, dunning, card expiry.
- `docs/decisions/receipts-and-tax.md` — receipts, acknowledgments, letters, year-end statements, the legal entity.
- `docs/decisions/agent-and-ai.md` — what a model or automation may do, the Anthropic gate, workflows, system actors.
- `docs/decisions/design-system.md` — colours, tokens, modals, mobile, vocabulary, empty states, org branding.
- `docs/decisions/portal-and-donor-network.md` — the donor portal, white-label surfaces, /giving, the directory, donor accounts.
- `docs/decisions/grants.md` — funders, deadlines, documents, restricted money, grant reports and import.
- `docs/decisions/major-gifts.md` — the pipeline, stage vs status, moves, portfolios and assignment, wealth score.
- `docs/decisions/memberships.md` — memberships, levels and renewals.
- `docs/decisions/forms.md` — giving pages, the builder and widget registry, peer-to-peer, form configs.
- `docs/decisions/tests-and-ci.md` — the battery, browser legs, tenant matrix, guards, pre-push, CI, deploys, TDZ, the speed rule.
- `docs/decisions/architecture.md` — stack, env vars, project layout, tabs, components, org scoping, the actor stamp, API keys, export, scale.
- `docs/decisions/why.md` — Ask why: the answer shape, the eight questions, template sentences, the number check.
- `docs/decisions/home-and-reports.md` — Home, the Dashboard, the Thread, Drift, tasks, goals, report definitions, board reports.
- `docs/decisions/people-and-records.md` — the person record: donors, orgs, non-donors, households, merge, deletion, profile, volunteers, events.
- `docs/decisions/accounts-and-billing.md` — sign-in, signup, onboarding, invites, roles, super admin, Settings, platform billing.
- `docs/decisions/staging.md` — staging, the staging walk, Ship and Roll back on /ops, hotfixes, the staging seed, Muse's sign-in.
- `docs/history/` — one file per brief, the why, not instructions. Index: `node scripts/ci/history-index.js`.
- `docs/architecture/` — ARCHITECTURE.md (the rules), the MAP-1 map, and the ratchet baselines.
- `docs/needs-jonathan/` — what waits on Jonathan, one file per brief. All of it: `node scripts/ci/needs-jonathan.js`.
- `tests/README.md` — the scratch stack, the browser-leg environment, and the individual suites.
