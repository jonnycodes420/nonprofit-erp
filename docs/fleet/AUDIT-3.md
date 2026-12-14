# AUDIT-3 · For the fleet

Run every click below as the walker in **org_stagewalk**, with made-up names. Run each item on three nights.
Each item lists its off-path clicks last. Nothing in this build sends mail; an email to a donor address is a FAIL.
Settings › Audit and the Done view are owner/admin screens. Run them as the officer too and note what the officer
sees: the Audit page is refused to the officer by design.

## Surfaces changed
- **Tasks › Done.** A task Steward closed on its own shows why, under its title: "Closed by Steward (background job:
  giftStartSteps): a gift came from them after it was opened". The same line is on the open task's sheet.
- **Settings › Audit.**
  - The Who list names each job: "Steward (background job: giftStartSteps)".
  - The Record list has "background job" and "task" rows a job wrote. It no longer offers "sweep" or "run auto lapse".
- **No new screen and no new number.**

## 1 · A declined card's task closes into Done, never disappears

**Clicks (each one writes):**
1. On a giving page in org_stagewalk, give $10 as a made-up person with Stripe's decline card
   (4000 0000 0000 0002). Tasks › Today shows "Their card was declined … Reach out?" for that person.
2. Give again with the same email and a good test card (4242 4242 4242 4242).
3. Within the hour (the sweep runs hourly), check:
   - The task has left Today and is in **Done**, with "Closed by Steward (background job: giftStartSteps): a gift came
     from them after it was opened".
   - Settings › Audit, Who = "Steward (background job: giftStartSteps)", shows a "closed" row for that task and a
     "ran" row for the run.
4. Off-path checks:
   - Press **Reopen** on that Done task. It returns to Today, and the "Closed by" line is gone.
   - Settings › Audit, Record = "background job": every row is a job's run or a person's Run now. It never comes back
     empty after a night of jobs.
   - Record = "task", Who = "Stripe (online)": the declined card's task has a "created" row by Stripe.

## 2 · Every task Steward opens has a line

**Clicks:**
1. On a made-up person's Thread, set a next step for today. It is on Tasks › Today.
2. Settings › Audit, search that person: a "task … created" row names who opened it (you, or the job/journey).
3. Off-path checks:
   - Count Today's tasks before bed and again at 05:10 ET. Any task that left has a row in Settings › Audit for that
     night. A task that left with no row is a FAIL. Name the task and the time.

## What could have broken nearby
- **Every periodic job now runs through one seam** (`jobQueue.define` → `jobTick`).
  - Watch `/ops` and `npm run status` for a job that stopped writing tick_log rows, or that alerts "not classified".
  - Watch Home's counts (they read the same tasks).
- **Reopening any task now clears its close reason.** Tick and untick a person's own task: it behaves as before.
- **The Audit page's record type is computed for old Run-now rows.** Its CSV and the row drawer should still open.
  A 500 on Settings › Audit is a FAIL.

## Which checks need a write
Items 1 and 2 write (gifts, a next step, Reopen), in **org_stagewalk only**. The Audit checks are reads.
