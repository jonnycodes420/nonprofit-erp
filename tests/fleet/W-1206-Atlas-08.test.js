// fleet: "Donors over $1,000 (count 14 and amounts correct, but Ledger Recheck One and Two each appear 4 times while the
// answer claims 'counted once each')."
// fixed by: ATLAS-19
// inputs: two people each filed as four records (one name, one email each), three other givers over $1,000, one under;
// "Which donors gave more than $1,000 in their lifetime?" and "Donors over a grand" (made-up data)
//
// The count is still the Donors page's Lifetime filter (records); the people are said once, and the line says why.
"use strict";
const { ok } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || ""));
const peopleOf = r => ((((r.lines || []).find(l => l.answer && l.answer.people) || {}).answer || {}).people || []);

run(async () => {
  const ORG = "org_fleet_w1206a08";
  const tok = await freshOrg(ORG, "Fleet W-1206-Atlas-08 (test)");
  for (const [name, amt] of [["Ledger Recheck One", 2686.20], ["Ledger Recheck Two", 1030]])
    for (let k = 0; k < 4; k++) await give(tok, await person(tok, name, { email: `${name.toLowerCase().replace(/ /g, ".")}@fleet.invalid` }), { amount: amt, date: dayOffset(-5), paymentMethod: "check" });
  for (const [name, amt] of [["Hollis Brackenbury", 2500], ["Bettina Marrowby", 1661], ["Cyril Tenpenny", 1210.25], ["Odile Smallwood", 90]])
    await give(tok, await person(tok, name), { amount: amt, date: dayOffset(-15), paymentMethod: "check" });
  for (const w of ["Which donors gave more than $1,000 in their lifetime?", "Donors over a grand"]) {
    const r = await askAtlas(tok, w);
    const line = said(r)[0] || "", names = peopleOf(r).map(p => p.name);
    ok(`"${w}": never "counted once each" while a person is filed twice`, !/counted once each/.test(line), line);
    ok(`"${w}": 11 records, 5 people, said in words`, /^11 records have lifetime giving over \$1,000/.test(line) && /They are 5 people/.test(line), line);
    ok(`"${w}": each name once in the list`, names.length === 5 && new Set(names).size === 5, names.join(" | "));
    ok(`"${w}": the doubled ones say Data Health`, /Ledger Recheck One is filed as 4 records and Ledger Recheck Two as 4/.test(line), line);
  }
});
