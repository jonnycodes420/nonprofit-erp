// fleet: "Include volunteer hours" for year-end statements: findable where she'd look (the year-end statement screen), with per-donor figures in the dry run.
// fixed by: TRUST-3
// inputs: Settings → Tax receipts → Year-end giving statements → Include volunteer hours → Dry run (made-up data in the test's own org)
//
// The box lived only on one profile's statement. Settings → Tax receipts → Year-end giving statements now has
// "Include volunteer hours" for the whole run, and its dry run lists each person the run writes to: what they gave in
// the year (the ledger's own sum) and, with the box ticked, the hours their statement will name. Without the box the
// dry run says plainly that hours are not on the statements. Hours are never money: totals are the same either way.
"use strict";
const fs = require("fs");
const path = require("path");
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");

const ORG = "org_fleet_w1130f01";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1130-Finance-01 (test)");
  await q(`UPDATE orgs SET receipts_enabled = true, legal_name = 'Fleet Lantern Society', ein = '12-3456789' WHERE id = $1`, [ORG]);
  const a = await person(tok, "Rosamund Peverell"), b = await person(tok, "Cassius Peverell-Hale");
  await give(tok, a, { amount: 120, date: "2025-04-02" }); await give(tok, a, { amount: 30.5, date: "2025-09-12" });
  await give(tok, b, { amount: 75, date: "2025-06-30" });
  await q(`INSERT INTO volunteer_shifts (id, org_id, person_id, date, hours, via, created_by, created_by_name) VALUES
             ('vs_w1130f01_1', $1, $2, '2025-05-03', 3.5, 'staff', 'system:fleet', 'Fleet test'),
             ('vs_w1130f01_2', $1, $2, '2025-10-11', 4, 'staff', 'system:fleet', 'Fleet test'),
             ('vs_w1130f01_3', $1, $2, '2024-10-11', 9, 'staff', 'system:fleet', 'Fleet test')`, [ORG, a]);

  const off = (await api("POST", "/receipts/year-end-run", tok, { year: 2025, dryRun: true })).body || {};
  ok("the dry run lists each person the run writes to", (off.rows || []).length === 2 && off.donorCount === 2, off.rows);
  const ra = (off.rows || []).find(r => r.donorId === a) || {}, rb = (off.rows || []).find(r => r.donorId === b) || {};
  ok("with what each gave in the year", ra.givenCents === 15050 && rb.givenCents === 7500, { a: ra.givenCents, b: rb.givenCents });
  ok("without the box, it says plainly that hours are not on the statements", ra.hours === null && /not on these statements/.test(off.hoursSentence || ""), off.hoursSentence);

  const on = (await api("POST", "/receipts/year-end-run", tok, { year: 2025, dryRun: true, includeHours: true })).body || {};
  const ha = (on.rows || []).find(r => r.donorId === a) || {}, hb = (on.rows || []).find(r => r.donorId === b) || {};
  ok("with the box, each person's hours in the year (3.5 + 4, never last year's 9)", ha.hours === 7.5 && hb.hours === 0, { a: ha.hours, b: hb.hours });
  ok("and the gifts are the same: hours are never money", ha.givenCents === 15050 && hb.givenCents === 7500);
  ok("the sentence counts the statements that will name hours", /^1 of 2 statements say how many hours/.test(on.hoursSentence || ""), on.hoursSentence);

  const ui = fs.readFileSync(path.join(__dirname, "..", "..", "client/src/components/settings/TaxReceiptsManager.jsx"), "utf8");
  ok("the year-end screen has the box, sent with the dry run and the real run", /data-testid="year-end-run-hours"/.test(ui) && (ui.match(/includeHours:yearEndHours/g) || []).length === 2);
  ok("the dry run's people are on the screen", /data-testid="year-end-dry-row"/.test(ui));
});
