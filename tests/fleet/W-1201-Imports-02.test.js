// fleet: "a standalone soft credit row (a soft credit whose gift is not in the same file) is set aside and the person lands as a $0 contact with no soft credit, while a soft credit attached to a gift in the same file works."
// fixed by: HONOR-1
// inputs: A gift file ($500 from the Hale Foundation on Mar 3), then a second file holding only a Soft Credit row for that gift, imported (made-up data in the test's own org)
//
// The reader only looked for a soft credit's gift inside its own file. Now the server looks among the org's gifts (by
// gift ID, else the one gift of that amount on that day from someone else) and the credit lands as a soft credit.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, run, cents } = require("./lib/org");
const grid = t => t.trim().split("\n").map(l => l.split(","));
const body = (fileName, text, answers = {}) => ({ fileName, sheets: [{ name: "Sheet1", grid: grid(text) }], answers });
const ORG = "org_fleet_w1201i02";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1201-Imports-02 (test)");
  await api("POST", "/sheet-import/commit", tok, { ...body("gifts.csv", `Name,Email,Amount,Date
Hale Foundation,grants@halefleet.invalid,500,2026-03-03`), importId: "imp_fleet_w1201i02a" });
  const c = await api("POST", "/sheet-import/commit", tok, { ...body("credits.csv", `Name,Email,Amount,Date,Type
Rowan Easterby,rowan@fleet.invalid,500,2026-03-03,Soft Credit`), importId: "imp_fleet_w1201i02b" });
  const sc = await q(`SELECT d.name, s.amount::text AS a, d.total_giving::text AS t FROM gift_soft_credits s JOIN donors d ON d.id = s.donor_id WHERE s.org_id=$1`, [ORG]);
  ok("Rowan lands with the $500 soft credit on the Hale Foundation's gift, and $0 of Lifetime (recognition, never money)",
    c.status === 201 && sc.length === 1 && sc[0].name === "Rowan Easterby" && cents(sc[0].a) === 50000 && cents(sc[0].t) === 0, sc);
  ok("nothing was set aside", c.body && !(c.body.aside > 0), c.body && c.body.aside);
});
