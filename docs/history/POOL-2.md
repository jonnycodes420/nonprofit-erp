# POOL-2 · Steward never runs out of database connections under a night of normal use

Class 7 (speed is a promise). A change, not a move.

## What the fleet saw (13 to 14 Dec, staging, a09defdf and e97d16e)

Pass 18, about 1:17 to 1:28 AM: /health said pool 10 of 10, idle 0; a blank dark dashboard; Donors' empty state with 99
donors on file; Finance's skeleton for over 30 seconds; Audit "Failed to fetch". capWaits read 26,316, then 60,597,
then climbed again on the next build. The nightly load had failed since 11 Dec (run #86 on 9d9e8f3) on latency, with
stored reports computed on the request.

## What was found

1. **capWaits is not an incident counter.** It counts a request's own reads waiting for one of its own five places
   (requestLimits.takePlace), cumulative since boot. A bundle of 20 reads waits for its places all the time. The
   counters that mean a person waited are busyAnswers and checkoutTimeouts. /health now gives each per minute beside
   its total, a state, and one sentence (server/perf/poolSignals.js).
2. **Who held the pool.** Staging's own record of holders (capacity_holders, read-only) for 1:15 to 1:30 AM: `GET
   /home/bundle` reached ten connections at once in every five-minute window, and was 124 of the night's connection-seconds
   (the next web holder, `GET /donors/:id/status`, 13). Opening Home sends four or five bundles at once (boot, shell,
   deck, rail, first reads), and each could hold five connections, so one person opening Home could take all ten.
   Reproduced locally: profile-speed1 §3 (one person's Home bundles, three times) peaked the pool at 10 of 10 on main.
   Fixed: one tab's bundles share one set of five places (requestLimits.sharePlaces, called by the bundle's
   answer(), keyed by org, user and the X-Steward-Tab id client/src/api.js sends); §3 now peaks at 5 for the tab and
   7 for the pool. Keyed by person alone (the first version), the nightly load's two staff on one sign-in shared five
   places and every bundle of theirs slowed (Home bundle p95 139 → 302 ms, profile open 1,359 → 1,776 ms).
   Railway's request log for the window is sampled (about a quarter of the requests), so the absence of 503s in it
   proves nothing; it did hold two 499s matching the fleet's screens: the Home bundle's preflight closed by the browser
   at 1:19:30, and `GET /donors` closed after 142 ms at 1:25:05.
3. **Stored reports computed on the request.** A stale stored answer (any change to a table it reads) was recomputed
   on the person's request, 1.9 s each for SYBUNT on the load's 25,000-person org: that was the nightly's p95 miss
   (31 of 38 SYBUNT asks stored, the other 7 computed). Now server/reports/storedServe.js serves today's stored answer
   with a `storedAnswer` note (stale, computedAt, a sentence) and `X-Org-Summary: stale`, and asks the worker's
   refresh for the org (storedRefresh.schedule, folded to one waiting). A report whose last computation took 400 ms or
   less waits up to 300 ms for that refresh by reading the store (at 1.5 s, Three-year and Year over year spent the
   whole wait on the load and their p95 rose to 1.55 s), so small orgs read the new figure at once. Reports
   shows "Updating: these figures are from …" and asks again every 3 s until the new answer is in.
   **The first version was wrong, and the load caught it.** It recomputed the answer in the web process
   (orgSummary.computeFresh runs the route as an in-process request with five places of its own) beside the worker's
   own refresh of the same answers. The branch's nightly load got about twice as slow on every route, with ten busy
   answers and the pool full 14.7% of the run against main's 4.8%. A background refresh in the web is still a web
   request. The web now reads and asks; only the worker computes.
4. **A blank page stood for "busy".** A read still busy after its one retry reached each screen's catch, and most drew
   their empty state: Donors showed "0 donors" and "No one here yet" under an "All 9,755" tab (reproduced on main's
   build with the read answered busy twice). api.js now announces a read that stays busy or never reaches Steward
   (lib/busyPage.js), and App's page frame (components/BusyNotice.jsx) shows "Steward is busy" or "Steward couldn't
   be reached" with Try again. Only a confirmed busy hides the page while it opens; a read that never reached Steward
   shows the notice above the page, because one failed read is often a part the page survives (the profile's rail:
   hiding it broke tests/hotfix1-profile.test.js §11 on CI, red twice, then green). A 503 without CORS headers (Railway's edge
   sends those) reaches the browser as "Failed to fetch": that case now says "couldn't be reached". The smoke walk's leg
   is tests/lib/busyNoticeLeg.js.
   The truth check (tests/lib/surfacesAgree.js) reads a stored report again while it says it is being brought up
   to date, as Reports does, and compares the current answer: import2-history's undo read Reports' annual report
   stale on CI's first run. Planted (stored-serve not asking for the refresh): 29 figures disagree, and stay stale,
   because an undo sends no event; it is the read's own ask that brings them current.
5. **The nightly load.** Not green, on main or on the branch. Eight CI runs on 14 Dec, same runner, same job:
   main e97d16e twice, the branch four times, the branch with stored-serve off once. Main's own two runs differ more
   than any pair (profile p95 1,181 and 2,038 ms; busy answers 0 and 13; pool full 5.9% and 16.4%). SYBUNT is the
   one clear change: main 2,091 and 3,705 ms, stored-serve off 2,297, the branch 814 and 679. What still fails on
   both: profile open p95 over 1.5 s, POST gifts, and reports that are not stored (Non-cash, Bookkeeper, LYBUNT).
   The first two versions of this branch made the load worse, and the load is what showed it: a refresh in the web
   (every route about twice as slow) and places shared per person (the load's two staff on one sign-in).

## Not done

The pool was not raised (the brief's rule), and the load does not say more connections are needed: busy answers
went from 0 to 13 between two runs of the same commit, so the misses are the runner's speed and the routes' own
cost, not the pool's size. The failing steps are the next brief's: the profile open's two reads, the gift write,
and the reports that are not stored.

## The CI red three times over: one tab's places deadlocked

The smoke walk's `/app/majorgifts` and `/app/pipeline` checks drew nothing for 8 s on CI three runs running (never locally), and on the third run list3-gaps waited 30 s on `GET /me`. Main's own red at the time (6470361b, shard 4 dead twice) was a different thing, the fleet suite's retry running past the shard's 45 minutes, with no smoke walk and no `/me` on it.

The cause was item 2's sharing. A statement asked inside a held connection (a transaction, an advisory lock) waits at the front of the queue, and went past the cap only when every place in use was a held callback, which made sense when every place was the same request's. With a tab's bundles sharing five places, the other four could be other bundles' plain statements waiting in Postgres for this one's lock. Each waited for the other until the limit. On a fast laptop the window almost never opens. On CI's slow runner it held a page's first reads.

Fix: on a tab's shared places, a nested statement never waits (`takePlace`, `nested && pl.person` goes ahead past the cap). A request's own places still queue as before. `tests/load1-no-jam.test.js` §4 builds exactly that shape with two TEST_MODE routes (`/test/shared-lock/hold` and `/wait`, behind `STEWARD_TEST_SLOW_SQL`). Red before: the holder answered at 3,170 ms past the 3,000 ms limit, and all four waiters got 503. Green after: 200 in 412 ms, and all four got 200. profile-speed1 §3 still holds one tab to 5 connections (14/14). A throwaway draft PR (#737) ran CI with the sharing switched off as the control.
