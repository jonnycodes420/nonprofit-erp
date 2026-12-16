// fleet: "Top 5 donors (slots 3 to 5 are the same duplicate record three times; Brackenridge and Ashgrove omitted)."
// fixed by: ATLAS-19
// inputs: one person filed as three records (one name, one email, each $2,686.20 lifetime), five other givers between
// $146,425 and $1,210.25; "Who are our top 5 donors?" and "Our five biggest supporters" (made-up data)
//
// Read in code (server/atlas/donorRank.js), grouped by Data Health's own likely-duplicate match (server/atlas/sameName.js).
"use strict";
const { ok, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || ""));
const peopleOf = r => ((((r.lines || []).find(l => l.answer && l.answer.people) || {}).answer || {}).people || []);

run(async () => {
  const ORG = "org_fleet_w1206a07";
  const tok = await freshOrg(ORG, "Fleet W-1206-Atlas-07 (test)");
  const fen = await person(tok, "Fenwick Holloway Trust"), deb = await person(tok, "Debra Quillfeather");
  const twice = [];
  for (let k = 0; k < 3; k++) twice.push(await person(tok, "Ledger Recheck One", { email: "ledger.recheck.one@fleet.invalid" }));
  const brk = await person(tok, "Brackenridge Lantern Trust"), ash = await person(tok, "Marisol Ashgrove"), ruf = await person(tok, "Rufus Tallgrass");
  await give(tok, fen, { amount: 146425, date: dayOffset(-90), paymentMethod: "check" });
  await give(tok, deb, { amount: 2825, date: dayOffset(-40), paymentMethod: "check" });
  for (const id of twice) await give(tok, id, { amount: 2686.20, date: dayOffset(-8), paymentMethod: "check" });
  await give(tok, brk, { amount: 2500, date: dayOffset(-30), paymentMethod: "check" });
  await give(tok, ruf, { amount: 1661, date: dayOffset(-20), paymentMethod: "check" });
  await give(tok, ash, { amount: 1210.25, date: dayOffset(-12), paymentMethod: "check" });
  const n = (await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND name='Ledger Recheck One' AND deleted_at IS NULL`, [ORG]))[0].n;
  ok("the fixture holds one person filed as three records", n === 3, n);
  for (const w of ["Who are our top 5 donors?", "Our five biggest supporters"]) {
    const r = await askAtlas(tok, w);
    const line = said(r)[0] || "", names = peopleOf(r).map(p => p.name);
    ok(`"${w}": five distinct people`, names.length === 5 && new Set(names).size === 5, names.join(" | "));
    ok(`"${w}": Ledger Recheck One once, said to be filed as 3 records`, (line.match(/Ledger Recheck One/g) || []).length === 1 && /Ledger Recheck One \(\$2,686\.20, filed as 3 records, possible duplicate, merge\? \(Data Health\)\)/.test(line), line);
    ok(`"${w}": Brackenridge comes back in the five`, /Brackenridge Lantern Trust/.test(line), line);
    ok(`"${w}": ranked 1 to 5 by lifetime`, /1\. Fenwick Holloway Trust \(\$146,425\), 2\. Debra Quillfeather \(\$2,825\), 3\. Ledger Recheck One/.test(line) && /4\. Brackenridge Lantern Trust \(\$2,500\), 5\. Rufus Tallgrass \(\$1,661\)/.test(line), line);
  }
});
