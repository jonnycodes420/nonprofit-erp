// fleet: "plain words date parser read 'Nov 30' as Nov 30 2027"
// fixed by: HONEST-6
// inputs: Atlas, typed on Tuesday Dec 1 2026 at 10 AM New York time: "remind me to call her, due Nov 30" (the plain-words reader Atlas and Tell Steward use, with the clock set)
//
// HONEST-6 item 6. A month and a day with no year meant the next one ahead, so a task "due Nov 30" typed on Dec 1 was a year
// off, and today's own date ("due Dec 1") was next year too. It is the nearest such day now: the past one when it is within the
// last 30 days, else the next. Both directions are held. Red on main: 2027-11-30 and 2027-12-01.
"use strict";
const path = require("path");
const { ok } = require("../helpers");
const { run } = require("./lib/org");

run(async () => {
  const A = await import(path.join(__dirname, "..", "..", "shared", "atlas.js"));
  const AD = await import(path.join(__dirname, "..", "..", "shared", "atlasDates.js"));
  const dec1 = AD.todayIn("America/New_York", new Date("2026-12-01T15:00:00Z"));
  const at = w => (A.whenFromWords(w, dec1) || {}).date;
  ok("'due Nov 30' typed Dec 1 is yesterday: overdue, not next year", at("remind me to call her, due Nov 30") === "2026-11-30", at("remind me to call her, due Nov 30"));
  ok("'due Dec 1' typed Dec 1 is today", at("due Dec 1") === "2026-12-01", at("due Dec 1"));
  ok("'due Dec 15' is two weeks ahead (the near future)", at("due Dec 15") === "2026-12-15", at("due Dec 15"));
  ok("'due Jan 8' is next month, across the year", at("due Jan 8") === "2027-01-08", at("due Jan 8"));
  ok("'due Oct 1', two months gone, is next October", at("due Oct 1") === "2027-10-01", at("due Oct 1"));
});
