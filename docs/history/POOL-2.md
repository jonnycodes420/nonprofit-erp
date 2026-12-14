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
   Fixed: a person's bundles share one set of five places (requestLimits.sharePlaces, called by the bundle's
   answer()); §3 now peaks at 5 for her and 7 for the pool.
   Railway's request log for the window is sampled (about a quarter of the requests), so the absence of 503s in it
   proves nothing; it did hold two 499s matching the fleet's screens: the Home bundle's preflight closed by the browser
   at 1:19:30, and `GET /donors` closed after 142 ms at 1:25:05.
3. **Stored reports computed on the request.** A stale stored answer (any change to a table it reads) was recomputed
   on the person's request, 1.9 s each for SYBUNT on the load's 25,000-person org: that was the nightly's p95 miss
   (31 of 38 SYBUNT asks stored, the other 7 computed). Now server/reports/storedServe.js serves the stored answer
   with a `storedAnswer` note (stale, computedAt, a sentence) and an `X-Org-Summary: stale` header, and refreshes it in
   the background (requestLimits.outside: no request place, no limit, not cancelled with the request). A report whose
   last computation took 400 ms or less waits up to 1.5 s for that refresh, so small orgs read the new figure at once;
   an ask never stored waits for its first computation. Reports shows "Updating: these figures are from …" and asks
   again every 3 s until the new answer is in.
4. **A blank page stood for "busy".** A read still busy after its one retry reached each screen's catch, and most drew
   their empty state: Donors showed "0 donors" and "No one here yet" under an "All 9,755" tab (reproduced on main's
   build with the read answered busy twice). api.js now announces a read that stays busy or never reaches Steward
   (lib/busyPage.js), and App's page frame (components/BusyNotice.jsx) shows "Steward is busy" or "Steward couldn't
   be reached" with Try again, in the page's place while it is opening. A 503 without CORS headers (Railway's edge
   sends those) reaches the browser as "Failed to fetch": that case now says "couldn't be reached". The smoke walk's leg
   is tests/lib/busyNoticeLeg.js.
5. **The nightly load on the branch:** see the PR and the report.

## Not done

The pool was not raised (the brief's rule). See docs/needs-jonathan/POOL-2.md for what the load says about it.
