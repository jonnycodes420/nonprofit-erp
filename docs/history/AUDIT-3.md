# AUDIT-3 · Nothing changes a person's tasks without a line in the audit saying who or what did it

Brief of 14 Dec 2026. Report: `.claude/reports/AUDIT-3.md` (main checkout). The brief names class "5 (the actor on
every write)"; ARCHITECTURE.md numbers class 5 as freshness. The class this build designs out is the actor on every
write. The numbering is the brief's to settle.

## Why
- **What the fleet saw.** Jarvis (night of 13 to 14 Dec, on a09defdf and e97d16e): two tasks due Today in
  org_stagewalk, the declined card's "call about the card" and a pledge reminder, were gone by morning with no count
  changed. Every audit filter, by background-job actor and by the record types "background job", "sweep" and "run
  auto lapse", came back empty for Dec 14.
- **What staging's rows say (read-only SQL).** Between 09:33 and 10:10 UTC there were no writes in org_stagewalk to
  tasks, threads, plan steps or write effects, so the replacement in that exact window is OPEN (not in the data). The
  nearest real silent write: at 05:47:11 UTC (00:47 ET) the unfinished-gift sweep, `giftStartSteps`, VOIDED W303
  Decline's "Their card was declined on December 13, 2026. Reach out?" task (`voided_reason gift_start_settled`). It
  ran from `jobQueue.define`, which never passed `recordTick`, so it had no tick_log row and no audit row, and a
  voided task is in no view and no search. The task had been opened by `system:stripe-webhook` at 04:48 UTC, with no
  audit row either: tasks a system actor opens never had one (82 such tasks on staging in 90 days).
- **The filters.** "sweep" and "run auto lapse" were rows of a person pressing Run now on a job, typed by the route's
  last word. They were never background jobs, and the "background job" type could not find them.

## What changed
- **One seam for every periodic job.** `server/jobs/jobTick.js` holds what `recordTick` did (classification, tick_log,
  one audit row per org a writing job changed), and `jobQueue.define` runs every job through it. All 59 periodic jobs
  are classified in `jobAudit.js`. The seam refuses an unclassified one.
- **A job closes, never voids.** `server/tasks/systemTasks.js` `closeTasks` is the one way a job closes a person's
  task: done, `closed_reason "Closed by <job>: <why>"` (shown in Done and on the task), and an audit row per task. The
  unfinished-gift sweep uses it and stamps `system:job:giftStartSteps`. Reopen clears the reason.
- **Every task change a job makes is audited where it lands.** Most jobs reach tasks through a Thread step that a
  trigger mirrors, from some forty statements. So inside a job, `server/db/query.js` runs each write to tasks,
  threads or grant deadlines with `steward.actor` set for that statement (`server/db/jobActor.js`, three round
  trips). The trigger `trg_task_system_audit` (`server/db/ddl/builds/2026-12-14-audit3.js`) writes a row for each
  task opened, closed, voided, reopened, renamed or deleted, and notes the org, so a job that returns no org list
  still gets its "ran" row. A task any `system:` creator opens outside a job (the webhook, a journey) is covered
  by the same trigger. The census of all 41 writing jobs is in `docs/decisions/agent-and-ai.md`.
- **Run now is a background job.** `/…/run`, `/…/run-*` and `/…/sweep` POSTs are typed "background job", action
  "ran", by the person who pressed it. Old rows read the same way, and the filter no longer offers "sweep" or "run auto lapse".
- **Repair.** `scripts/ops/audit3-voided-by-jobs-readonly.js` counts, by org, the tasks the old sweep voided and the
  system-opened tasks with no audit row. Read only. Putting old voided tasks into Done is left to REPAIR-1.
