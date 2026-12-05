// fleet: "Enter a deposit line matching an existing posted gift exactly (donor, amount, date) ... Both parsed as brand-new gifts with no duplicate warning; in Wave 22 the flow even offered to create the existing donor as a new person."
// fixed by: SAFE-4
// inputs: a made-up "Wrenfield Boatworks, Inc." with a $1,000 gift on Nov 25; a deposit slip for Nov 25 reading "Wrenfield Boatworks 1000"
//
// SAFE-4 item 4. The line is "Already on file: $1,000 from Wrenfield Boatworks, Inc., Nov 25", placed on the person on
// file (never a new person), and recording the slip writes no second gift. The suites carry the rest:
// tests/fix11-deposits.test.js §10 (twins, "Record it anyway") and tests/real-shaped.test.js §S4 (the truth check).
// Red on main: the line is "New donor" and the commit writes a second person and a second $1,000.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

const ORG = "org_fleet_w1205dp";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1205-Deposit-01 (test)");
  const d = await api("POST", "/donors", tok, { name: "Wrenfield Boatworks, Inc." });
  const donorId = d.body && (d.body.id || (d.body.donor && d.body.donor.id));
  const g = await api("POST", `/donors/${donorId}/gifts`, tok, { amount: 1000, date: "2026-11-25", type: "cash", paymentMethod: "Check" });
  ok("a posted $1,000 gift on Nov 25", g.status < 300, g.body);
  const body = { paste: "Wrenfield Boatworks\t1000", depositDate: "2026-11-25", slipTotal: "1000" };
  const plan = (await api("POST", "/deposits/plan", tok, body)).body || {};
  const l = (plan.lines || [])[0] || {};
  ok("the line is already on file, on the person on file, in the fleet's words",
    l.state === "on_file" && l.donorId === donorId && l.needs === "Already on file: $1,000 from Wrenfield Boatworks, Inc., Nov 25", l);
  const c = await api("POST", "/deposits/commit", tok, body);
  const n = async sql => (await q(sql, [ORG]))[0].n;
  ok("recording the slip writes no second gift and no second person", c.status === 201 && c.body.gifts === 0
    && (await n(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1`)) === 1 && (await n(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND deleted_at IS NULL`)) === 1, c.body);
});
