## SIGNAL-1 · CI's green means every suite passed the first time, and a red night has a name on it (2026-12-07)

A consulting run on Dec 6 found three straight red load nights, suites that passed only on
their retry, and a shard that failed while the bot called the run green: "A checker that cries
wolf trains everyone to ship on amber, which is how a real red gets waved through at 30
customers."

### The run that was called green (47675048646, ATLAS-18, PR #656)

Attempt 1: shard 4's suites all passed (list3-gaps on its retry), then its after-battery check
(NUMBERS-6) found `org_race1` with a stored total of $167.00 against $185.00 of gifts, and the
shard failed. The `test` job went red. Two things said otherwise:
- the bot's comment, posted by `flaky-list.js` on every run with a retry, said "The build is
  green; the flake is not fixed" at 17:22, the same minute `test` went red. The sentence was
  fixed text, written without asking the gate;
- the summary's headline was `Suites: 362 passed, 0 failed`. It counted suites only, so a red
  after-battery check and three retry-only passes read as all green.

Then "Re-run failed jobs" made attempt 2. Shard 4 passed, and `test` read only the newest
artifact of each shard, so it was green and auto-merge merged. Nothing remembered attempt 1. The
stale total was a real race in race1's concurrent gift writes. It was waved through.

### What changed

- `scripts/ci/merge-report.js` + `gate-verdict.js` are the last step of `test`. They read every
  attempt's shard jobs and artifacts through the API (a copied job keeps its old start time, so
  each run is counted once). They count each shard job's conclusion as well as its file. Any
  suite that failed or passed only on its retry, in any attempt, is red, with the first run's
  error (`firstErr`, new in the shard result). Replayed on 47675048646 attempt 2, the run that
  merged, it is red: attempt 1's after-battery check, list3-gaps, clean1-merge and stale2.
- The report is the step summary and a PR comment. Its first line says GREEN or RED, and the
  flaky comment no longer says anything about the build's colour.
- `shard-report.js` counts a retry-only pass as red, and its last line says NOT GREEN.
  `npm run affected` runs with no retry, prints every red suite by name, says when it ran
  against a `BASE` it did not boot, and its last line says "not green".
- `tests/quarantine.json` (`tests/lib/quarantine.js`) holds each suite with its cause and a
  date. It lasts 28 days at most. tenant-matrix and security are never quarantined. On the
  `until` day the suite gates again.
- CLAUDE.md's "rerun that job once" is gone: a re-run cannot make a suite's red green.

### The 14 days of retries (564 CI runs, 31 suites)

Fixed (test-side races, unless marked):
- **stale2** (134). The route inventory was built mid-suite by booting a server (~10 s). That
  idled the test's keep-alive socket past the server's 5 s, so the next login got "other side
  closed". Now built before any socket opens.
- **nav1-menu** (35), **touch1** (1), **access1-roles §5** (6). The audit row is written after
  the response finishes, and the suites read it at once. They now wait for it.
- **numbers1-foot** (17). Not a race: #662's far-outside ask (409) met its random edit amounts.
  It answers the ask.
- **capture1-zero-day** (12), **clean1-merge** (7). Queue work was read before it ran. They now
  drain the queue first.
- **lag1** (7), **stale1** (2). A product bug: Donors.jsx logged a read cut off by leaving the
  page as a console error, and MajorGifts.jsx's plan read did the same. Both now skip an abort.
- **pledges2** (1). Its TODAY was fixed at module load, and the run crossed midnight. It now
  compares against the day taken at the check.

**access1-roles §1's not_found** (ATLAS-18's "returned not_found on a Settings route this diff
doesn't touch"). This was not the Settings route. `POST /auth/register-org` answered 404:
SECURE-3 closed that door outside TEST_MODE, and access1 boots server.js in-process with
`DISABLE_RATE_LIMIT=1` but never `TEST_MODE=1`. CI's job env sets TEST_MODE, so CI was green;
every laptop run through `npm run affected` was red. The suite then printed sign-up's refusal as
the Settings route's answer. Reproduced here on this worktree's own shard ("refusedBy": "POST
/auth/register-org", 404). The suite now sets TEST_MODE and names a refused request. `affected`
also says when it runs against a `BASE` it did not boot.

Quarantined until Dec 21, each with its cause: 21 suites, listed in `tests/quarantine.json`. Two
of them are real product problems, not test timing: **list3-gaps** (55) is a 30 s hang on
`/privacy`, `/me` and `/donors/counts` right after a Cmd+K profile open, with no pool wait in
the server log; **race1-concurrency** holds a task-repeat advisory lock for 60 s under ten
concurrent ticks.

Also real, and unchanged here: `/finance/funds-detail/rows` answers 500 on a fresh org (logged
in access1's run, never asserted). The after-battery race on org_race1's stored total stays a
gating red.

### The load nights

The load job has been red every night since Nov 26. Four causes come back:

| night | failure | cause | verdict |
|---|---|---|---|
| Dec 4 | 4 routes over p95 1 s (sybunt 1638 ms) | the runner (seed 25 s), plus stored reports recomputed during the request | real but load-shaped |
| Dec 4, 6 (and Dec 2) | Board 503 "too long" in IMPORT-14's truth check | the check fired 23 requests at a 10-connection pool on 125K gifts, three of them full exports | the test (fixed: two waves) |
| Dec 5 (and Nov 28-30) | seed `deadlock detected` | the seed's database-wide ANALYZE against boot's background CREATE INDEX CONCURRENTLY | the test (fixed: waits for the builds and the worker, retries a deadlock) |
| Dec 5 (and Nov 29, 30, Dec 3) | IMPORT-14 "the 25K file undoes: no gifts left", 62,000 left | the 100K undo runs as a worker job that the test never waited for | the test (fixed: waits for its reversed_at) |
| Dec 6 | 13 routes over the bar, profile open 1826 ms | a slow runner (seed 40 s) and the two real patterns below | real but load-shaped |

Dec 6's "all jobs failed in 13 minutes" is the one `load` job with two failed steps.

Real, and left for the next build because they touch Atlas and Reports code other builds have
open:
- `askEngine.giftSet` pulls every gift row in the fiscal year into JS to add them up for "How
  much have we raised this year?". It was the statement Postgres timed out on Dec 2. Sum in SQL.
- sybunt and giving-summary recompute during the request when stale (about 22% of calls, up to
  4.3 s). Unstored reports queue behind the report lane's three places.

From now on a red night opens an issue labelled `load` with the run's link and the failed steps.
