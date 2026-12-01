// fleet: "receipt file totals exclude the total row and email row so they do not match the file's raw total."
// fixed by: HONOR-1
// inputs: A gift file of three gifts ($100), a Total row ($100) and a row with only an email, imported; the receipt read (made-up data in the test's own org)
//
// The receipt's "File" was what it counted, never the file's own column. Now it starts from the file's column total and
// names each part it did not count.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, run, cents } = require("./lib/org");
const grid = t => t.trim().split("\n").map(l => l.split(","));
const body = (fileName, text, answers = {}) => ({ fileName, sheets: [{ name: "Sheet1", grid: grid(text) }], answers });
const ORG = "org_fleet_w1201i06";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1201-Imports-06 (test)");
  const c = await api("POST", "/sheet-import/commit", tok, { ...body("gifts.csv", `Name,Email,Amount,Date
Wren Ashdale,wren@fleet.invalid,30,2026-11-10
Xavi Morland,xavi@fleet.invalid,30,2026-11-11
Yara Coldwell,yara@fleet.invalid,40,2026-11-12
Total,,100,
zed@fleet.invalid,,`), importId: "imp_fleet_w1201i06" });
  ok("the receipt foots to the file: 'File total $200 · total row $100 not counted · 1 email-only row with no amount'",
    c.status === 201 && c.body.fileTotal && c.body.fileTotal.sentence === "File total $200 · total row $100 not counted · 1 email-only row with no amount", [c.status, c.body.fileTotal]);
});
