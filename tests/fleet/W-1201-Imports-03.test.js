// fleet: "the changed-amount duplicate check only covers live gifts, so after an import is undone, resending the same gift ID at $999 sails through with no flag. An undone import leaves no gift ID trace."
// fixed by: HONOR-1
// inputs: A file with gift ID ST-001 at $250, imported and undone, then the same ID at $999 previewed (made-up data in the test's own org)
//
// Undo deleted the gift and with it the only trace of ST-001. Now import_gift_ids keeps every gift ID an import wrote,
// marked undone, and the $999 row is "changed since your last import".
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, run, cents } = require("./lib/org");
const grid = t => t.trim().split("\n").map(l => l.split(","));
const body = (fileName, text, answers = {}) => ({ fileName, sheets: [{ name: "Sheet1", grid: grid(text) }], answers });
const ORG = "org_fleet_w1201i03";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1201-Imports-03 (test)");
  const at = a => body("ids.csv", `Name,Email,Amount,Date,Gift ID
Tamsin Holloway,tamsin@fleet.invalid,${a},2026-11-30,ST-001`);
  const c = await api("POST", "/sheet-import/commit", tok, { ...at(250), importId: "imp_fleet_w1201i03" });
  const un = await api("POST", `/imports/${encodeURIComponent(c.body.importId || "imp_fleet_w1201i03")}/reverse`, tok, {});
  const u = (await api("POST", "/sheet-import/understand", tok, at(999))).body || {};
  const cq = (u.questions || []).find(x => x.id === "changedGifts");
  ok("after the undo, ST-001 at $999 is flagged with the original $250 and the undo said",
    un.status === 200 && cq && / came in on .+ at \$250 and that import was undone; the file now says \$999$/.test(cq.rows[0].sentence), cq && cq.rows);
});
