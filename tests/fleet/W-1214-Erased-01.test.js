// fleet: "Erased people still surface as linked Erased person rows in Atlas exact $5, Atlas volunteer answer, Calendar, Thread, Reports comparison, Finance gift-detail export."
// fixed by: ERASE-2
// inputs: two made-up givers erased (one today, one with the open task, Thread step, thank-you draft and calendar meeting that rows from before still carry); every surface the fleet named, and the ones beside them, read as the admin and as a staff member
//
// ERASE-2 items 1 and 2. Reproduced on staging (org_stagewalk, admin, 15 Dec): Calendar named two, the 3-year comparison
// named five with ten links, December's gift-detail file named five. One function names a person on a row now
// (shared/numbers/giftPerson.js). Red on main, both roles: Atlas's largest gift, the
// Calendar, the comparison and both gift-detail reads; the admin's Thread.
"use strict";
const { api, ok } = require("../helpers");
const { freshOrg, run } = require("./lib/org");
const { erase2Org, surfaces, leak } = require("../lib/erase2Fixture");
const ORG = "org_fleet_w1214eras1";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1214-Erased-01 (test)");
  const f = await erase2Org(ORG, tok);
  for (const [who, t] of [["admin", tok], ["staff", f.staff]]) for (const [label, m, p, b] of surfaces(f)) {
    const r = await api(m, p, t, b), bad = r.status < 300 ? leak(f, r) : null;
    ok(`${who} · ${label}: no name, no link`, r.status < 300 ? !bad : who === "staff" && r.status === 403, bad || r.status);
  }
});
