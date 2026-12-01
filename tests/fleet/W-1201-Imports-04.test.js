// fleet: "malformed text file stalls safely but is never refused in plain words"
// fixed by: HONOR-1
// inputs: A .txt file of plain sentences dropped on Import (made-up text in the test's own org)
//
// The reader asked its "nothing" question, a mapping screen for a file with nothing to map. Now a file with no column
// readable as a name, email, amount or date is refused in one sentence, and the write refuses it too.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, run, cents } = require("./lib/org");
const grid = t => t.trim().split("\n").map(l => l.split(","));
const body = (fileName, text, answers = {}) => ({ fileName, sheets: [{ name: "Sheet1", grid: grid(text) }], answers });
const ORG = "org_fleet_w1201i04";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1201-Imports-04 (test)");
  const f = body("meeting-notes.txt", `we met on tuesday and talked
about the spring plans
nothing else to report`);
  const u = (await api("POST", "/sheet-import/understand", tok, f)).body || {};
  ok("refused in one sentence, with no mapping question", u.refused && u.refused.sentence === "This file doesn't have any columns Steward can read as people or gifts." && !(u.questions || []).length, [u.refused, (u.questions || []).map(x => x.id)]);
  const c = await api("POST", "/sheet-import/commit", tok, { ...f, importId: "imp_fleet_w1201i04" });
  ok("and Import writes nothing", c.status === 422 && c.body.error === "not_people_or_gifts", [c.status, c.body]);
});
