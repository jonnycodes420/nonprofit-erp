// fleet: "'How much did we raise today?' answered the fiscal year total ($57,150.70) instead of today ($10, 1 gift)." "'How much
// did we raise this month last year?' ... truth is December 2025, $25, 1 gift."
// fixed by: ATLAS-20
// inputs: $10 today, $25 on the 2nd of this month a year back, $300 last month (made-up data)
//
// Read in code: shared/atlasDates.js periodOf, in the org's day.
"use strict";
const { ok, api } = require("../helpers");
const { civilDay, dayOffset } = require("../clock");
const { askAtlas, peopleOf, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

run(async () => {
  const tok = await freshOrg("org_fleet_w1207a03", "Fleet W-1207-Atlas-03 (test)");
  const today = civilDay(), ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7));
  const a = await person(tok, "Thaddeus Wrenmoor"), b = await person(tok, "Imogen Saltcombe");
  await give(tok, a, { amount: 10, date: today, paymentMethod: "check" });
  await give(tok, b, { amount: 25, date: `${ty - 1}-${String(tm).padStart(2, "0")}-02`, paymentMethod: "check" });
  await give(tok, b, { amount: 300, date: dayOffset(-40), paymentMethod: "check" });
  const t = said(await askAtlas(tok, "How much did we raise today?"));
  ok('"How much did we raise today?": $10', centsIn(t) === 1000, t);
  for (const w of ["How much did we raise this month last year?", "How much did we raise the same month last year?"]) {
    const l = said(await askAtlas(tok, w));
    ok(`"${w}": $25 in ${MONTHS[tm - 1]} ${ty - 1}`, centsIn(l) === 2500 && l.includes(`${MONTHS[tm - 1]} ${ty - 1}`), l);
  }
});
