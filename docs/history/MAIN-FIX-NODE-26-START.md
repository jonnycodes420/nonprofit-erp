# MAIN-FIX · The server starts on Node 26 whatever order its files load in

2 Jan 2027. Every deploy to staging after 2de42018 was refused: the new web server never became ready. Its log said
`ERR_REQUIRE_ESM_RACE_CONDITION`: `server/receipts/statementRuns.js` (#1261) had begun to `require()` `shared/leftOut.js` at the
top of the file, and `server/boot/steps-2.js` had just started an `import()` of `shared/ackLetter.js`, which brings in the same
file. Node 26 ends the process for that. GitHub's tests run on Node 22, which allows it, so they were green.

About 40 other top-level `require()`s ask for a shared file that some `import()` also starts loading. They worked only because of
which file came first, so moving the one line would have left the next one waiting. `server/boot/sharedFirst.js` now loads every ES
module in `shared/` before the server's first own line (0.3 s), and the order no longer matters.

Reproduced on Node 26.15.1: main ended at start-up twice out of twice; with the change the web server and the worker both start.
The guard is in `tests/script-guards.test.js`. Starting the server on Railway's Node in CI is a separate change.
