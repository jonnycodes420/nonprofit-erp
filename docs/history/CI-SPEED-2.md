## CI-SPEED-2 · Every suite still runs on every build, in about half the time (2026-12-24)

- **Why.** The slowest shard took 39 to 45 minutes and every merge waited for it.
- **What was measured first.** One suite at a time left a shard's four cores 22 to 58% busy. `import-systems`
  (1,785 s) and `smoke-walk` (1,247 s) were each longer than a shard should be. Over 800 s of a battery
  was spent waiting out thirty-second limits for things the screen no longer draws.
- **Split.** `import-systems` runs one system a part (6), `smoke-walk` five parts, `numbers1-foot` two (250
  sequences each, a seed each). The gate counts parts as it counts suites.
- **Two lanes a shard**, each with its own database, server and ports. 22 suites that measure time run alone at the end.
- **Dead waits.** `perf-app` waited 30 s nine times for a deck Home lost in HOME-7; `smoke-walk`, `breaker`,
  `onboard4`, `list2-list-shows`, `money4`, `stale1`, `flows5`, `flows6` and `table1-columns-clean` had their own.
- **The server looked its helper modules up on every database statement** (`require` inside
  `server/shared/requestLimits.js`): a quarter of its busy time under the tests. They are kept after the first look.
- **Eight jobs, not six.** On six the average shard fitted 25 minutes and the slowest runner's did not (28 to 30).
- **Why suites froze.** On a trial run the new stall report caught `menu-deletes`, one of #915's three, doing it again: machine, server and
  database all idle. `access2-portfolio` boots its own server on the shard's database and had exited with one of its
  jobs mid-run; the row stayed `running` until the reaper's ten minutes, and every write after it waited 30 s for it.
  Such a row is now cleared when its suite ends. #915's three freezes (FIX-86 read them as slow
  machines) fit the same pattern: several suites in a row slow, then normal; no report exists to prove those.
- **A green run re-run whole went red**: GitHub deletes the earlier attempt's files on "Re-run all jobs", and the merge
  report called those shards DEAD. It now takes that attempt's own green `test` for them, and nothing less.
- **Tried and dropped:** turning Postgres's JIT and `synchronous_commit` off in CI. The battery was no quicker.
