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
  ok("the reconciliation's erased line is the $96 typed in", line.cents === 9600, line);
  ok("Left out says the same $96, for one erased person", row.cents === 9600 && row.name === "1 erased person", row);
  ok("with the same sentence", !!row.why && row.why === line.sentence, { row: row.why, line: line.sentence });
  const dead = v.leftOut.find(x => x.reason === "deceased") || {}, back = v.leftOut.find(x => x.reason === "refunds_only") || {};
  ok("everyone else left out shows the books' figure too", dead.cents === 4000 && back.cents === -2000, { dead, back });
  ok("and nothing on the page names either of them", !/Quickthorn|Delphine/.test(JSON.stringify(v)));
});
