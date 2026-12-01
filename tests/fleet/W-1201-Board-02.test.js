// fleet: "board pack says 35 volunteer hours in November vs the Volunteers page's 32 hours in all of 2026."
// fixed by: HONEST-6
// inputs: Reports → Board pack for this year so far; Volunteers (the roster's "N hours given so far in <year>") (made-up data in the test's own org: a volunteer's 5-hour shift, and a 3-hour shift by a person later erased)
//
// HONEST-6 item 3: a bug, not a definition. The board pack read the hours source (every served shift by a person not
// deleted); the Volunteers page added up its roster's rows, and an erased person is on no roster. On the walk org the 3
// hours between 35 and 32 were exactly one erased person's shift. The page's year total now reads the board pack's source
// and says how many of the hours were by people not on the roster. Red on main: the page said 5 where the pack said 8.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { civilDay, dayOffset } = require("../clock");

run(async () => {
  const ORG = "org_fleet_w1201vol";
  const tok = await freshOrg(ORG, "Fleet W-1201-Board-02 (test)");
  const year = civilDay().slice(0, 4);
  const day = dayOffset(-1) >= `${year}-01-01` ? dayOffset(-1) : civilDay();
  const v = await person(tok, "Wilhelmina Thorncastle", { person_types: ["volunteer"] });
  const gone = await person(tok, "Aldous Fernwhistle", { person_types: ["volunteer"] });
  const s1 = await api("POST", `/donors/${v}/volunteer-hours`, tok, { date: day, hours: 5, role: "Pantry" });
  const s2 = await api("POST", `/donors/${gone}/volunteer-hours`, tok, { date: day, hours: 3, role: "Pantry" });
  ok("two shifts are logged", s1.status < 300 && s2.status < 300, [s1.status, s2.status, s1.body, s2.body]);
  await q(`UPDATE donors SET erased_at = NOW() WHERE id=$1 AND org_id=$2`, [gone, ORG]);   // erased later (the erase flow's own mark)
  const bp = (await api("GET", `/board-pack?from=${year}-01-01&to=${civilDay()}`, tok)).body || {};
  let packHours = null;
  const find = o => { if (!o || typeof o !== "object") return; if (o.key === "volunteerHours" && "value" in o) packHours = Number(o.value); for (const x of Object.values(o)) if (x && typeof x === "object") find(x); };
  find(bp);
  const ro = (await api("GET", "/volunteer-hub/roster", tok)).body || {};
  ok("the board pack counts both shifts: 8 hours", packHours === 8, packHours);
  ok("the Volunteers page's year total is the board pack's: 8 hours", ro.hundredthsThisYear === 800, ro.hundredthsThisYear);
  ok("and it says 3 of them were by people not on the roster", /8 hours given so far in \d{4} \(3 hours of them by people not on the roster\)/.test(ro.sentence || ""), ro.sentence);
});
