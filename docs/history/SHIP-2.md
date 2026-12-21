# SHIP-2 · the fleet's verdict reaches Ship by itself (20 Dec 2026)

**Why.** On 18 Dec prod got a build Jarvis hadn't walked and shipped the fee-box bug. The fleet's
report reached Ship only when someone uploaded it through "Import a walk report", and the Ship card
listed what was unverified without ever holding a ship.

**What.** `server/admin/fleetVerdicts.js` holds the one way a report lands (`record`): the board's
`ops_imports` row exactly as the import made it, plus one append-only `fleet_verdicts` row for the
commit (a trigger refuses UPDATE and DELETE). The fleet posts to `POST /ops/walk-results` with a
key whose SHA-256 is `FLEET_WALK_KEY_SHA256`; the import box calls the same `record`. The Ship card
reads the newest row for staging's commit; with none, or a FAIL, the press answers 409
`needs_reason` until a one-line reason (10 to 300 characters) comes with it, and the reason goes
into `prod_ships.reason` and ship.yml's `reason` input.

**Learned.** Prod's /ops is where Ship is pressed and it reads its own database, so the fleet
posts to prod's API about staging's commit; the page's prefill therefore comes from
`GET /fleet/staging-commit`, not from the page's own /health. A route sweep that fills `:id` with
a made-up id can't see a leak behind a 404, so the guard asks the report route for a real id.
The first CI run found the app's first download (main-*.js) 0.06 KB over its 32 KB ceiling with
one more lazy route in main.jsx, so /fleet/report is drawn by NotFoundPage.jsx (the catch-all's
own chunk) and main.jsx is unchanged. It also found an em dash in the page's placeholder and a raw
ISO date on screen; both read as words now.
