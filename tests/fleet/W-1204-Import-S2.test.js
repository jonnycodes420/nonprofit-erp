// fleet: "a file missing its Amount column is silently reinterpreted as a people list with no warning."
// fixed by: SAFE-3
// inputs: no-amount.csv (Name,Email,Date; two made-up people), previewed
//
// SAFE-3 item 2. The preview says "No amount column, so this reads as a list of people, not gifts." Red on main: nothing said it.
"use strict";
const { api, ok } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

const ORG = "org_fleet_w1204imp2";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1204-Import-S2 (test)");
  const R = await import("../../shared/sheetRead.js");
  const text = "Name,Email,Date\nRhoswen Tallis,rhoswen.t@fleet.invalid,2026-11-02\nSilas Whitcombe,silas.w@fleet.invalid,2026-11-03\n";
  const u = (await api("POST", "/sheet-import/understand", tok, { fileName: "no-amount.csv", sheets: [{ name: "Sheet1", grid: R.gridFromText(text) }] })).body || {};
  ok("the preview says: 'No amount column, so this reads as a list of people, not gifts.'", u.fileKind === "people" && u.noAmount === "No amount column, so this reads as a list of people, not gifts.", { kind: u.fileKind, noAmount: u.noAmount });
});
