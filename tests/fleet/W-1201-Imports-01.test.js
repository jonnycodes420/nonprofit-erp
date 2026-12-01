// fleet: "Notes in an import file that a donor is deceased or do-not-contact are silently ignored: the deceased donor imports with 'Email them' available and no deceased flag, and the do-not-contact donor keeps automatic emails following settings."
// fixed by: HONOR-1
// inputs: A gift file whose Notes column says "Deceased 2024" on one row and "do not contact" on another, imported with every default (made-up names in the test's own org)
//
// IMPORT-13 listed such notes under "Mark them as the notes say", unticked, so the default import set nothing. Now each
// flag is one grouped question, ticked by default, and the default marks them.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, run, cents } = require("./lib/org");
const grid = t => t.trim().split("\n").map(l => l.split(","));
const body = (fileName, text, answers = {}) => ({ fileName, sheets: [{ name: "Sheet1", grid: grid(text) }], answers });
const ORG = "org_fleet_w1201i01";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1201-Imports-01 (test)");
  const f = body("donors.csv", `Name,Email,Amount,Date,Notes
Odile Fairweather,odile@fleet.invalid,100,2026-03-01,Deceased 2024
Piers Lockhart,piers@fleet.invalid,50,2026-03-02,do not contact
Quill Amberly,quill@fleet.invalid,20,2026-03-03,`);
  const u = (await api("POST", "/sheet-import/understand", tok, f)).body || {};
  const qs = (u.questions || []).filter(x => x.kind === "personFlag");
  ok("the preview asks both, ticked: '1 person is marked deceased in this file. Mark them deceased in Steward?'",
    qs.some(x => x.text === "1 person is marked deceased in this file. Mark them deceased in Steward?" && x.answer === "yes") && qs.some(x => x.flag === "doNotContact" && x.answer === "yes"), qs.map(x => x.text));
  const c = await api("POST", "/sheet-import/commit", tok, { ...f, importId: "imp_fleet_w1201i01" });
  const by = Object.fromEntries((await q(`SELECT name, deceased, do_not_contact FROM donors WHERE org_id=$1`, [ORG])).map(r => [r.name, r]));
  ok("imported with the defaults: Odile is deceased, Piers is Do not contact, Quill is neither",
    c.status === 201 && by["Odile Fairweather"].deceased === true && by["Piers Lockhart"].do_not_contact === true && !by["Quill Amberly"].deceased && !by["Quill Amberly"].do_not_contact, by);
});
