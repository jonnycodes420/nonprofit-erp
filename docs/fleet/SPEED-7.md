- **SPEED-7-F1** · Right after a staging deploy (within ten minutes of `/health.buildSha` changing), open Donors in the walk org and sort by Room to give. The first sort answers within a second, and so does each sort after it.
- **SPEED-7-F2** · Open Finance > Gifts by fund in the walk org, save a gift, then open Gifts by fund again. Each look answers within a second.
- **SPEED-7-F3** · The nightly load run: the "SPEED-5 budget" table has five lines at 30,000 and every p95 is under its budget, and the summary has an "Event loop (SPEED-7)" line.

# SPEED-7 · For the fleet

**The rule, said once:** no request counts a whole org on the server's one thread. Room to give's ranks are kept by the
worker, so the first look after a deploy reads them instead of counting everyone, and the work that stalled the server
during the load run is off the request path.

**Which checks write.** F2 saves one gift in org_stagewalk (a made-up person, an amount under $100 that differs from the
person's last gift). F1 and F3 only read.

**The clicks**
- F1: watch `GET /health` on the staging API until `buildSha` is the new commit, then within ten minutes: the rail > Donors >
  the Room to give column header (admin, or the major gifts permission). Time from the click to the first row; then click it
  twice more. A first sort over a second is a FAIL with the time. At the walk org's 2,508 people the ranks are counted fresh
  (the worker keeps orgs of 5,000 people or more); the first-look change shows at 30,000, which is F3's.
- F2: the rail > Finance > Reports > Gifts by fund (by group: funds, fiscal year). Time to the table. Then a person > Giving >
  "+ Add Gift", save, back to Gifts by fund. Both looks under a second; the fund's total moves by the gift, to the cent.
- F3: the newest run of "Nightly load" on main. Its summary's budget table: POST /donors/:id/gifts, GET /donors,
  GET /donors/counts, GET /reports/by-group, GET /donors (Room to give), each at 30,000 under its budget (800, 800, 500,
  500, 800 ms). A line over its budget for one night shows as a warning; over two nights running, the run is red, and that
  is the FAIL. The "Event loop (SPEED-7)" line names the stalls of 100 ms or more and what was in flight; report it as
  written.
