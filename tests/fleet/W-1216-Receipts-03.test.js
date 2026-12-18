// fleet: "Erased people are $96 in the reconciliation and $156 in Left out, and why (a $60 gap)."
// fixed by: YEAREND-2
// inputs: Settings, Tax receipts, a run: Beside the books against Left out, and why, with one person erased ($96) and one erased and in Trash ($60) (made-up org)
//
// Reproduced on staging, Dec 16: nothing of somebody in Trash is in any total, and Left out added theirs back because they
// were erased too. The money beside a person left out is now the books' own figure. Red on main: $96 against $156.
"use strict";
const { ok } = require("../helpers");
const { freshOrg, run } = require("./lib/org");
const { yearend2Org, makeRun } = require("../lib/yearend2Org");
const ORG = "org_fleet_w1216rc3";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1216-Receipts-03 (test)");
  const { Y } = await yearend2Org(ORG, tok);
  const v = (await makeRun(tok, Y)).view, line = v.books.lines.find(l => l.key === "erased") || {}, row = v.leftOut.find(x => x.reason === "erased") || {};
  // FIX-66: an erased person's gifts are in no total, so the books' giving has no $96 for a line to explain; Left out still
  // says what they gave ($96, never the binned person's $60 too), on Finance's erased line.
  ok("the reconciliation has no erased line: their $96 is in no total", !line.key, line);
  ok("Left out says $96, for one erased person", row.cents === 9600 && row.name === "1 erased person", row);
  ok("and says it is on Finance's erased line, in no total", /erased line, in no total/.test(row.why || ""), row.why);
  const dead = v.leftOut.find(x => x.reason === "deceased") || {}, back = v.leftOut.find(x => x.reason === "refunds_only") || {};
  ok("everyone else left out shows the books' figure too", dead.cents === 4000 && back.cents === -2000, { dead, back });
  ok("and nothing on the page names either of them", !/Quickthorn|Delphine/.test(JSON.stringify(v)));
});
