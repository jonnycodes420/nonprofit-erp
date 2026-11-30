# HOUSE-1 · Every module has one home, and the root stops growing

Structure only: no behaviour, copy or number changed, and each PR proved it.

## What happened
- **The root went from 123 loose `.js` files to 3**: `server.js` (the entry), `worker.js` (the
  worker's entry) and `db.js` (the SPLIT-2 shell, which `readSource("db.js")` stitches and 231 files
  require; moving it buys no structure). `scripts/ci/root-ratchet.js` keeps it there; its baseline
  (`docs/architecture/baseline/root-js.json`) only shrinks, and it was red-proven on PR #606.
- **119 modules moved** in five PRs (data health, groups, insights and AI; the person record; giving,
  money and finance; mail, jobs and the request helpers; sign-in, billing, orgs and the public pages),
  with `git mv`, imports rewritten and no shims. `scripts/lib/movedModules.json` lists every move.
  `auth.js` moved (to `server/auth/auth.js`): the route map showed it is sign-in middleware with no
  state of its own, read by every caller at the same moment wherever it lives.
- **`figureSources.js` (3,316 lines) became `server/figures/`**: `engine.js` (the helpers and the
  engine), nine domain files of sources, `registry.js` (the one SOURCES object) and `index.js`, which
  fills it in the original key order and exports the same names. Every piece is marked as a SPLIT-2
  piece, so `readSource("figureSources.js")` is the old file byte for byte. The largest file is 874 lines.
- **The route map** (`docs/architecture/route-map.md`, `scripts/ci/route-map.js`): every route and
  screen to the modules that compute its answer, regenerated and checked in CI's guards job.

## Decisions worth knowing
- **Drift's engine, the lapse rule and orgTime went to `shared/numbers/`, not `server/`.** Lost & Found's
  page bundles all three in the browser (`client/vite.config.js` converts them by name), and code the
  browser runs is shared code. `shared/` is an ES module package, so a CommonJS file there fails to
  load; `shared/numbers/` is CommonJS and the Vite dev plugin already accepted it. `arch-check` treats
  `shared/numbers/` as the home of numbers and exempts it, so it names these three as *not* homes
  (`NOT_A_NUMBER_HOME`): they keep every check they had at the root (Drift's one money-math line stays counted).
- **`personMatch.js` went to `server/shared/`**: `server/donors/personMatch.js` is LIST-2's search rule.
- **Readers of source text see the old text.** `readSource()` reads a moved module, and every
  `require()` of one inside a stitched file, back as it was at the root, so the suites that pin source
  lines and `route-diff.js`'s stitched hash did not move. route-diff reads `../figures` as `figureSources`.
- **One file in the split keeps its own copy of a late value**: `server/figures/grants.js` reads
  `_gs` (shared/grantShape.js, which the engine imports as it boots). A copy taken at load would stay
  null, so the part sets its own from the engine's same `_gsReady` promise.

## The equivalence test (this build's one new test)
`tests/house1-equivalence.test.js` runs on `split-*` branches (and `EQUIV_STRICT=1`): one org from the
real-shaped files, read by the PR's tree and main's on the same database, every GET route it can fill,
every figure source an answer names, every source in the registry's spec. Red-proven twice with a
one-cent plant in money.js (60, then 113 fields red). What it taught along the way:
- **Some GETs still write.** First reads create default rows (`portal_settings`, `workflows`) and
  recompute scores, and the writes invalidated the stored org summaries between passes. A warm-up pass
  now takes those writes. That a GET writes at all is for the next brief (CLAUDE.md: a GET never
  changes state).
- The stored answers (`org_summary`, `org_changes`) are keyed by `org_key`, not `org_id`, and outlive
  an org that is deleted and recreated; the test clears them.
- Listed as volatile: the audit trail and the sessions (each pass's own export and sign-in add rows)
  and `/perf/` (a process's pool peak).
- `GET /finance/funds-detail/rows` answers 500 on main and on every PR (`reading 'rows'` of
  undefined). For the next brief.
- **Some scans read a folder whole and the root by name.** polish2-voice's en-GB scan and its
  ISO-date scan read every file under `server/` but only some root files; a root module they never
  read went red once it moved in, for wording it had always had. Each now skips a module moved
  from the root that it did not read there (movedModules.json), so its scope is what it was.
- **Main went red on Monday 30 Nov for two fixtures that slipped on the calendar** (sales1-crm §12,
  a meeting two hours before 01:50 on a Monday; flows6 §5, yearly gifts counted in days that
  straddled October and November). main-fix #607.
- The codemod (kept outside the repo) missed these forms, and the test or the checks caught each:
  `createRequire(import.meta.url)("../x.js")` in `shared/mailboxLog.js`, an inline `require("./x")`
  in a spawned or inline script (`security.test.js`, `surfaces-agree.test.js`), and a later
  segment of `path.join(ROOT, "shared", "pricing.js")` taken for a root path, and a suite's own
  require helper given bare names (`R("orgTime")` in tests/lib/reportsSpeed2Main.js).
- With the stored answers on, one tree could serve an answer the other stored; the test runs every
  pass with `ORG_SUMMARY_OFF=1`, so each tree computes every answer itself.
