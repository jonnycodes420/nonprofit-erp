// fleet: "'Which donors gave more than $1,000 in their lifetime?' failed 8 consecutive times ... 'Who gave more than $500 in
// November?' also returned nobody." "The failing path renders filter tiles 'Gave more than $1,000 in all, in Their Lifetime'."
// fixed by: ATLAS-20
// inputs: last month, one person $600 and one $300 + $300 (summed), one $400; one person $1,200 in all (made-up data)
//
// Read in code: shared/showMe.js, the month a period of the summed amount, said "in total in <month>".
"use strict";
const { ok, api } = require("../helpers");
const { civilDay, dayOffset } = require("../clock");
const { askAtlas, peopleOf, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

run(async () => {
  const tok = await freshOrg("org_fleet_w1207a02", "Fleet W-1207-Atlas-02 (test)");
  const today = civilDay(), ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7));
  const lm = tm === 1 ? { y: ty - 1, m: 12 } : { y: ty, m: tm - 1 };
  const d = n => `${lm.y}-${String(lm.m).padStart(2, "0")}-${String(n).padStart(2, "0")}`;
  const [a, b, c, e] = [await person(tok, "Thaddeus Wrenmoor"), await person(tok, "Imogen Saltcombe"), await person(tok, "Leopold Ashgrove"), await person(tok, "Rosalind Thistlebury")];
  await give(tok, a, { amount: 600, date: d(10), paymentMethod: "check" });
  await give(tok, b, { amount: 300, date: d(11), paymentMethod: "check" }); await give(tok, b, { amount: 300, date: d(12), paymentMethod: "check" });
  await give(tok, c, { amount: 400, date: d(13), paymentMethod: "check" });
  await give(tok, e, { amount: 1200, date: dayOffset(-200), paymentMethod: "check" });
  const w = `Who gave more than $500 in ${MONTHS[lm.m - 1]}?`, r = await askAtlas(tok, w), names = peopleOf(r).map(p => p.name).sort();
  ok(`"${w}": the two whose gifts sum over $500 there, said "in total in ${MONTHS[lm.m - 1]} ${lm.y}"`,
    names.join() === "Imogen Saltcombe,Thaddeus Wrenmoor" && said(r).includes(`in total in ${MONTHS[lm.m - 1]} ${lm.y}`) && !/Nobody/.test(said(r)), { names, line: said(r) });
  const l = said(await askAtlas(tok, "Which donors gave more than $1,000 in their lifetime?"));
  ok('"Which donors gave more than $1,000 in their lifetime?": names Rosalind, no "Their Lifetime" tile', /Rosalind Thistlebury/.test(l) && !/Nobody|Their Lifetime/.test(l), l);
});
