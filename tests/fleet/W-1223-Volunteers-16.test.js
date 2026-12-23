// fleet: "VOLUNTEER SHIFTS ACCEPT EXACT DUPLICATES: two identical shifts saved with no warning; hours doubled to 4."
// fixed by: FIX-87
// inputs: one made-up volunteer, 2 hours on one day, sent twice
//
// Red on main: the second saves and the hours read 4.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { dayOffset } = require("../clock");
const ORG = "org_fleet_w1223vo16";

run(async () => {
  const tok = await freshOrg(ORG, "Larkhill Shifts (fleet test)");
  const P = await person(tok, "Marlow Tetherby", { person_types: ["volunteer"] });
  const log = b => api("POST", `/donors/${P}/volunteer-hours`, tok, { date: dayOffset(-1), hours: 2, role: "Shelving", ...b });
  const hours = async () => Number((await q(`SELECT COALESCE(SUM(hours),0) h FROM volunteer_shifts WHERE org_id=$1 AND person_id=$2`, [ORG, P]))[0].h);
  const one = await log({}), two = await log({});
  ok("the same shift again is asked about, and nothing is added", one.status < 300 && two.status === 409 && two.body.code === "same_shift" && /Is this another shift\?$/.test(two.body.sentence) && (await hours()) === 2, { one: one.status, two, hours: await hours() });
  ok("\"Yes, another shift\" adds it", (await log({ confirmSame: true })).status < 300 && (await hours()) === 4, await hours());
  ok("another day, or other hours, isn't asked about", (await log({ date: dayOffset(-2) })).status < 300 && (await log({ hours: 3 })).status < 300);
});
