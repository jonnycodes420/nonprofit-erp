# SPEED-7 · No request counts a whole org on the server's one thread

**Why.** SPEED-6 left two budgets over at 30,000 people. Gifts by fund's median was about 250 ms, but its p95 came from
moments when the whole server stalled, and nobody could say what stalled it. Room to give's first look after a server start
counted the whole org (1.3 s when quiet), and that one look set its p95. Neither had been measured on staging.

**What stalled the server** (the web's CPU profile and an event-loop stall log during a twenty-user load run on main,
30,000 people, on a morning when yesterday's stored answers were still on file):

1. **Drift's first look of the day.** `driftGiftAnswers` works out every person whose stored answer is not for today, in one
   synchronous loop: 29,236 people, 1.9 s at 30,000. 89 blocks of up to 271 ms in the run, 7.6 s of CPU. Gifts by fund asked
   beside it waited up to 1,650 ms. The six-hourly `refreshStoredDrift` job only caught the day turn hours later.
2. **The bundle's row copies.** Inside a bundle (the profile, Home), each statement's answer is shared and copied per caller.
   The copy used `structuredClone` on every JSON value: 7 times slower than a plain copy, up to 434 ms on one answer.
3. **Room to give's whole-org count** (`prospect.roomToGive`): 596 ms of JavaScript plus 494 ms building the facts, once per
   process, on the first request.

**What changed.**
- `server/perf/loopStalls.js`: every process keeps its event-loop delay and each stall of 100 ms or more with the route shapes
  in flight. `/health.loop` carries it; the nightly load run prints the stalls inside its own window.
- Drift's loop lets other requests through every 500 people, and `refreshStoredDrift` runs every 15 minutes, not 6 hours. It
  skips an org whose answers are already today's, so it works each org out once, soon after its day turns, in the worker.
- The bundle's copy is a plain recursive copy of the driver's values (a Date, a Buffer, or plain JSON).
- `room_rank_store`: the worker keeps each big org's Room to give ranks (job `roomRanksWarm`, at boot and every ten minutes,
  orgs of 5,000 people or more). A web process with nothing kept starts from that row and works out only the people changed
  since, by SPEED-6's xmin rule. The worker never starts from its own row, so a wrong row is written over. The truth check
  (`surfacesAgree` roomStore) holds the stored ranks to a fresh count.
- The nightly load run fails when a budget is over on two nights running. It reads the night before's summary
  (`PREVIOUS`); over on one night is a warning; with no night before to read, a miss fails.
- `node scripts/load/ten-orgs.js staging` measures the five budgets on staging, inside `railway run`, as the walker.

**What was learned.**
- A p95 over budget on a route whose stored answer is 3 ms is another route holding the thread. Look at the stall log first.
- The first look of the day is its own case. Every per-day store (Drift's answers, Room to give's ranks, the stored reports)
  has a first reader each morning. If no job has worked the store out before then, that reader pays for the whole org.
- Staging's walk org lists 2,508 people but holds 177,111 person rows: 174,263 are in the trash, from undone walk imports.
  Staging is far below 30,000 live people, so what it shows is the round trip to its database, not the size.
