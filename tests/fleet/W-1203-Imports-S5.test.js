// fleet: "the sheet type dropdown offers only People, Gifts and Leave out; there is no Pledges option, so the $777 pledge row in the workbook landed as a gift."
// fixed by: SAFE-2
// inputs: tests/fleet/fixtures/W-1203-Imports-S5/workbook-with-pledges.xlsx (Read Me, Donors, Gifts, Pledges with a $777 row), Donors > Import & tools > Import a spreadsheet
//
// The sheet picker offers Pledges. A sheet named Pledges (or Commitments, Promises) is read by the same word
// rule as a CSV's Type column (shared/importTypeWords.js), so its rows are promises, never money received; her
// answer per sheet wins either way. tests/real-shaped.test.js §I11.6 runs the full import of the same file.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, api } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

const XLSX = require(path.join(__dirname, "..", "..", "client", "node_modules", "xlsx"));
run(async () => {
  const R = await import("../../shared/sheetRead.js");
  const W = await import("../../shared/sheetWorkbook.js");
  const tok = await freshOrg("org_fleet_w1203i05", "Saltmarsh Choir (fleet test)");
  const file = path.join(__dirname, "fixtures", "W-1203-Imports-S5", "workbook-with-pledges.xlsx");
  const sheets = R.gridsFromWorkbook(XLSX.read(fs.readFileSync(file), { type: "buffer", cellDates: true }), XLSX);
  const body = { fileName: "workbook-with-pledges.xlsx", sheets };
  ok("the sheet type dropdown offers Pledges", W.SHEET_KINDS.some(k => k.key === "pledges" && k.label === "Pledges"));
  const u = (await api("POST", "/sheet-import/understand", tok, body)).body || {};
  const c = u.counts || {};
  ok("the Pledges sheet is read as Pledges", ((u.tables || []).find(t => t.sheet === "Pledges") || {}).pledgeSheet === true, u.tables);
  ok("the $777 row is a pledge, not a gift", (u.pledges || []).some(p => p.cents === 77700 || p.pledgeCents === 77700) && !(u.gifts || []).some(g => g.cents === 77700),
    { gifts: (u.gifts || []).map(g => g.cents), pledges: (u.pledges || []).map(p => p.pledgeCents) });
  ok("received money is the Gifts sheet only: 4 gifts, $1,890.00", c.gifts === 4 && c.giftCents === 189000 && c.pledges === 2 && c.pledgeCents === 107700, c);
});
