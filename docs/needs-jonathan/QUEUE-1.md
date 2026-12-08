## QUEUE-1 · turn on the merge queue for main (2026-12-08)

- GitHub → the repo → **Settings → Rules → Rulesets → `main-protection` → Edit**. Under **Require status checks to pass**, untick **Require branches to be up to date before merging** (the queue does that job now) and leave `test` required.
- Same page, tick **Require merge queue** and set: Merge method **Squash and merge** · Build concurrency **5** · Minimum group size **1** · Maximum group size **5** · Wait time to meet minimum group size **5** minutes · Status check timeout **75** minutes · Merge strategy **Only merge non-failing pull requests** (the "require all queue entries to pass required checks" option). Save. This replaces the PIPE-1 settings (group 1, 60 minutes).
- Then tell the QUEUE-1 tab "queue is on": it opens the two docs-only PRs and the planted-failure PR for the proof. Until then automerge and keep-current behave exactly as today.
