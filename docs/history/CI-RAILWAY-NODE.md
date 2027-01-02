# CI-RAILWAY-NODE · A change the server can't start with on Railway's Node goes red before it merges

2 Jan 2027. The follow-up to `MAIN-FIX-NODE-26-START.md`: main would not start on Node 26, which Railway runs, while every
check on GitHub was green on Node 22, so five merges waited behind a staging that refused them all.

ci.yml has one new small job, `starts`. It installs the server's packages, takes the newest LTS Node (what Railway picks when
the repo names no version) and runs `scripts/ci/starts.sh`: the web server and then the worker, each against an empty
database, until `/health` answers and three seconds more. `test` is red unless it passed. It is skipped where the battery is
(documents only, the marketing lane, a pull request on hold).

Proven able to fail: with #1272's line taken out of `server/boot/share.js` it is red on Node 26.15.1 with
`ERR_REQUIRE_ESM_RACE_CONDITION` and green on Node 22, which is exactly how the fault got past. It is red too when the
database can't be reached.

Not done: pinning one Node version for Railway and the tests together. That changes what production runs, so it is a separate
decision. Until then a new LTS reaches Railway and this job at about the same time, and this job says so if it breaks the start.
