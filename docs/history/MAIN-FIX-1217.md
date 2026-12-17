# MAIN-FIX-1217 · two suites main passed only on a retry (17 Dec)

**undo1-effects §2 (run 50141866567, on #805) was a product bug.** Reopening step one of a two-step journey now and
then left it done. `planEffects.advanceWithEffects` recorded what a tick moved in the order `snapshot()` read the steps,
and the read had no order. A reverse runs newest first and a plan has one open step (`cult_step_one_open`). When step two
was recorded first, the reverse tried to open step one while step two was still open, the index refused, and the effect
was kept ("a newer next step is already open"). With no statistics on the table Postgres used the `(plan_id, seq)` index,
which is the right order by luck. Once autovacuum analyzed it, it read in row order, which depends on where each update
landed. Nothing in #805 caused it. The step that opened is now recorded last, whatever order the rows came in.
The suite pins the bad order (step one's row moved behind step two's, then ANALYZE).

**profile-speed1 §3 (run 50135426536, on #809) was the measure.** "Never the whole pool" read `poolPeak`, every
connection the process holds. The tab held its five; the rest was background work in the same process: the journey
check that the suite's own sign-in and reset POSTs set off 1.2 s later, the outbox relay, the job queue's claims and its
health tick. Background work may hold up to eight (two are kept for the web), so on a slow runner five and five made
ten. Nothing in #809 caused it. `/perf/peaks` now also gives `webPeak`, the connections web requests hold, and §3 reads that.

Rows already left wrong by the first one are not repaired: `write_effects` with kind `plan_advanced` and an
`undo_reason` of "kept: a newer next step is already open" names them.
