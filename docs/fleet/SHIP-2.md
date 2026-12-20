# SHIP-2 · Jarvis's verdict reaches Ship by itself

What changed: a walk report can be posted with the fleet key, at `/fleet/report` in a browser or
`POST /ops/walk-results` from the runner. Each post is kept by commit (`fleet_verdicts`) and feeds
the board exactly as "Import a walk report" does. /ops's Ship card shows the newest verdict on the
commit staging serves, with its time, top five fails and the full report, or "Not walked yet".
Pressing Ship on "Not walked yet" or on a FAIL asks for a one-line reason first.

**New standing step, every walk:** at the end of the walk, post the report to
https://www.stewardapp.dev/fleet/report (prod's page: prod's /ops is where Ship is pressed), or
let the runner post it (`docs/needs-jonathan/SHIP-2.md` has the curl line). Check the commit it
shows is the one you walked (`/health` on staging), and read the "not read" lines it lists.

Until Jonathan sets the key (`docs/needs-jonathan/SHIP-2.md`), every post answers "The fleet key
is wrong": that is expected, and F1 to F3 wait for it.

- **SHIP-2-F1** · Open /fleet/report, paste tonight's report with the key, and see it read back with the right commit and counts.
- **SHIP-2-F2** · /ops Ship card shows that verdict for staging's commit, with its top fails and the report link.
- **SHIP-2-F3** · With a wrong key, /fleet/report says the key is wrong and nothing appears on /ops.
- **SHIP-2-F4** · (Jonathan) On a commit with no verdict, Ship asks for a reason.

Off the happy path: post the same report twice (the second says "Already posted: nothing
changed"); post a report with no PASS, PARTLY or FAIL line (refused, with its lines listed); give
a short commit (the button stays off and says why).

What could break nearby: "Import a walk report" now asks for the commit too (prefilled with
staging's); the board and This morning must read exactly as before; GATE-1's "Not verified by the
fleet yet" list on the Ship card is unchanged. No writes to Harborlight; nothing sends.
