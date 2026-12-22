## CI-SUITE-LIMIT · A suite that hangs is stopped, red and named, and the shard finishes (2026-12-22)

Two shards were lost in one day with nothing saying which suite did it.

- **PR #891, shard 5 (run 51053248532):** give3-pages, about a minute long, passed "§10 editorial:
  and with the box left alone" and never spoke again. The job hit its 70 minutes and was cancelled.
  Its logs were uploaded, but a cancelled shard writes no result, so the gate said DEAD and named nothing.
- **PR #894, shard 4 (run 51089449254):** not the time limit. GitHub's note on the job is "The hosted
  runner lost communication with the server", at 67 minutes. A lost machine uploads nothing, so what
  it was running is not known.

`tests/lib/suiteLimit.js` runs every suite under its own limit: three times its recorded seconds,
from 5 to 45 minutes, its retry included. Replayed over 167 shard runs (10,922 suite runs, retries
included), none went over. A suite past it is stopped with what it started, its log ends with a
STALLED line, it is red and not retried, and the shard runs the rest and reports.

Not covered: a runner GitHub loses still leaves no log, and several stalls in one shard can still
add up to the job's 70 minutes.
