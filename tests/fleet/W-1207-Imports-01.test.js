// fleet: "The Pledges sheet import stored due 2027-03-31 and 2027-06-30 both as Dec 31, 2027." And "a $0 Amount row with
// pledge_total 1200 is set aside and pledge_total is ignored."
// fixed by: MONEY-2
// inputs: tests/fleet/fixtures/W-1207-Imports-01/pledges-due-dates.xlsx (Donors; Pledges with Due Date 2027-03-31 and
// 2027-06-30, and one row Amount $0, pledge_total 1200), Donors > Import & tools > Import a spreadsheet, then Import
//
// Read in code: shared/sheetRead.js singleDue moved every due date to Dec 31 of its year, the file's own included
// (FIX-58's rule for a date counted from the event, applied to all); and a $0 Amount was set aside before the
// pledge total was read. The file's own date is the due date, and a pledge total stands in for a $0 or blank Amount.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, api, q } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

const XLSX = require(path.join(__dirname, "..", "..", "client", "node_modules", "xlsx"));
const ORG = "org_fleet_w1207i01";
run(async () => {
  const R = await import("../../shared/sheetRead.js");
  const tok = await freshOrg(ORG, "Fleet W-1207-Imports-01 (test)");
  const file = path.join(__dirname, "fixtures", "W-1207-Imports-01", "pledges-due-dates.xlsx");
  const sheets = R.gridsFromWorkbook(XLSX.read(fs.readFileSync(file), { type: "buffer", cellDates: true }), XLSX);
  const body = { fileName: "pledges-due-dates.xlsx", sheets };
  const u = (await api("POST", "/sheet-import/understand", tok, body)).body || {};
  const due = name => ((u.pledges || []).find(p => p.who === name) || {}).dueDate;
  ok("the preview keeps the file's due dates: 2027-03-31 and 2027-06-30, never Dec 31, 2027",
    due("Hesper Vandermeer") === "2027-03-31" && due("Lucan Ottershaw") === "2027-06-30", (u.pledges || []).map(p => [p.who, p.dueDate]));
  const isolde = (u.pledges || []).find(p => p.who === "Isolde Brackwater");
  ok("the $0 Amount row with pledge_total 1200 is a $1,200 pledge, not set aside", !!isolde && isolde.pledgeCents === 120000, { isolde, counts: u.counts });
  // Import, then read what was stored.
  const start = await api("POST", "/sheet-import/commit", tok, { ...body, background: true });
  let job = null;
  for (let i = 0; start.status === 202 && i < 400; i++) {
    const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(start.body.importId)}`, tok);
    if (j.status === 200 && j.body.status !== "running") { job = j.body; break; }
    await new Promise(r => setTimeout(r, 150));
  }
  const stored = await q(`SELECT d.name, p.amount::float AS amount, p.due_date::text AS due,
                                 (SELECT string_agg(i.due_date::text, ',' ORDER BY i.seq) FROM pledge_installments i WHERE i.pledge_id = p.id) AS inst
                            FROM pledges p JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id WHERE p.org_id = $1 ORDER BY d.name`, [ORG]);
  const by = n => stored.find(s => s.name === n) || {};
  ok("Import stores each pledge due on the file's own date", !!job && by("Hesper Vandermeer").due === "2027-03-31" && by("Hesper Vandermeer").inst === "2027-03-31"
    && by("Lucan Ottershaw").due === "2027-06-30" && by("Lucan Ottershaw").inst === "2027-06-30", { job: job && job.status, stored });
  ok("…and the pledge_total row as a $1,200 pledge due 2027-09-30", by("Isolde Brackwater").amount === 1200 && by("Isolde Brackwater").due === "2027-09-30", stored);
});
