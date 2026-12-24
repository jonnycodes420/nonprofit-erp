// fleet: "One answer (call first donor) named Brackenridge instead of Home's number 1 Fenwick and said 'tomorrow' when asked for
// today, with a trailing refusal line after the answer."
// fixed by: ATLAS-20
// inputs: three people each with a first gift and nothing since, so Home's five is not empty (made-up data)
//
// Read in code: server/atlas/todayAsk.js, the same list as Home (GET /home/five), for today; the sentence ends whole.
"use strict";
const { ok, api } = require("../helpers");
const { civilDay, dayOffset } = require("../clock");
const { askAtlas, peopleOf, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

run(async () => {
  const tok = await freshOrg("org_fleet_w1207a06", "Fleet W-1207-Atlas-06 (test)");
  let k = 0; for (const n of ["Thaddeus Wrenmoor", "Imogen Saltcombe", "Leopold Ashgrove"]) await give(tok, await person(tok, n, { phone: "555-0100" }), { amount: 2000 - 500 * k++, date: dayOffset(-8 - k), paymentMethod: "check" });
  const five = ((await api("GET", "/home/five", tok)).body || {}).open || [];
  const r = await askAtlas(tok, "Which donor should I call first today?"), l = said(r);
  ok("Home's five is not empty", five.length > 0, five);
  ok('"Which donor should I call first today?": Home\'s number 1, today, ends whole', five.length > 0 && l.startsWith(`Call ${five[0].name} first today`) && !/tomorrow/i.test(l) && !/(?:^|\s)\d{1,2}\.\s+(?=\d{1,2}\.\s|$)/.test(l), { want: five[0] && five[0].name, l });
  ok("one answer, no refusal line after it", (r.lines || []).length === 1, (r.lines || []).map(x => x.line));
});
