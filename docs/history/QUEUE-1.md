## QUEUE-1 · A green PR joins the merge queue and lands without anyone pulling main in (2026-12-08)

On 7 and 8 Dec the split PRs landed one at a time. `main-protection` required each PR to be up to
date with main, so every merge put every other open PR behind; `keep-current.yml` pulled main in and
each ran CI again for about 40 minutes. Five PRs took most of a day, and #685 sat with conflicts for
seven hours waiting on a fix main already had.

PIPE-1 had built most of the queue: `ci.yml` listens for `merge_group`, the battery reads the queue's
base, automerge enqueues and keep-current stands down when main has a `merge_queue` rule. What was
missing, found by reading every workflow a ruleset might require:
- **CodeQL never ran on `merge_group`.** Harmless today; if it were ever required the queue would
  wait for it forever. It runs there now.
- **`invariants/approved` is a commit status set only on the PR head.** Required on main, the queue's
  commit would never get it. The `queue` job in `invariants.yml` now copies the queued PR's decision
  onto the queue's commit (success only if it was success), so it is still decided before entry.
- **The GATE-1 `approved` job always passed `--squash --delete-branch`**, which the queue's own
  settings own. It now enqueues like `enable` does.
- **An ejected PR heard nothing.** `test` now comments the merge report on it, but only when the PR
  has really left the queue: an entry behind a failed one is re-queued, and a comment there would
  blame the wrong PR.
- `scripts/ci/queue-pr.js` reads the PR number from the queue branch
  (`gh-readonly-queue/main/pr-<N>-<sha>`) and never guesses.

The settings (squash, concurrency 5, groups 1 to 5, 5-minute wait, 75-minute timeout) replace
PIPE-1's group-of-one, because with five shards' worth of CI a group of one serialises the day again.
