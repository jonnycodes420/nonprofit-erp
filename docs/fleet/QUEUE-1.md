# QUEUE-1 · For the fleet

**Invariant:** once a PR's checks pass, GitHub's merge queue tests it on top of main plus everything
ahead of it and merges it, so no PR waits on a hand refresh, and nothing merges that hasn't passed the
full battery against the exact main it lands on.

This build changes CI only. No screen, report, dialog or flow in Steward changed.

## Surfaces changed
- None in the app. In GitHub: a PR's checks (`test`, CodeQL, `invariants/approved`) now also run on the
  merge queue's commit, and a PR the queue takes out gets a comment with the merge report.
- Staging: a queued merge is an ordinary push to main, so staging deploys once per merge, as before.

## Clicks to try for the next three nights
1. **Staging is on the newest merge.** Open https://staging.stewardapp.dev, read
   `<meta name="build-sha">` and `/health`'s `buildSha`. Right: both equal main's newest commit
   (or the commit before it, if a merge landed in the last 20 minutes or during the 11:30 PM to
   3:15 AM hold). Wrong: staging two or more merges behind outside the hold.
2. **A normal walk still finds a normal app** (org_stagewalk, admin, then as staff). Open Home, a
   donor profile and Reports. Right: no change from the night before; nothing here was touched.
3. **Off the happy path: a merge during the hold.** If the morning's main has a merge stamped between
   11:30 PM and 3:15 AM ET, check staging's `buildSha` after 3:15 AM. Right: it caught up to that merge
   by itself; nobody re-pushed.

## What could have broken nearby
- The staging deploy and `staging/walk` (they key on each push to main; a queue merge is one).
- Auto-merge for a PR that edits `docs/INVARIANTS.md` (it still waits for Jonathan's Approve on /ops).

## Needs a write
- None. All three checks only read.
