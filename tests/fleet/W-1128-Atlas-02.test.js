// fleet: a January 2026 list included someone whose last gift was Apr 5, 2026 (Atlas, "Who gave in January 2026?")
// fixed by: ATLAS-13
// inputs: Atlas prompt: "Who gave in January 2026?" (made-up data in the test's own org)
//
// One person gave $40 and $35 in January and $500 in April; another gave $60 in January only. "Who gave in January
// <year>?" lists both, each with their money IN January ("$75 in January <year>"), never the April gift as their last.
// Before ATLAS-13 a "who" list over a period showed each person's stored last gift, from after the period.
"use strict";
const { ok } = require("../helpers");
const { civilDay } = require("../clock");
const { freshOrg, person, give, run } = require("./lib/org");
const { askAtlas, peopleOf, centsIn } = require("./lib/atlas");

const ORG = "org_fleet_w1128a02";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1128-Atlas-02 (test)");
  const y = Number(civilDay().slice(0, 4)) - 1;
  const mar = await person(tok, "Marguerite Fallowmere");
  await give(tok, mar, { amount: 40, date: `${y}-01-09`, paymentMethod: "check" });
  await give(tok, mar, { amount: 35, date: `${y}-01-22`, paymentMethod: "check" });
  await give(tok, mar, { amount: 500, date: `${y}-04-05`, paymentMethod: "check" });
  const tob = await person(tok, "Tobias Wrenfield");
  await give(tok, tob, { amount: 60, date: `${y}-01-15`, paymentMethod: "check" });

  const r = await askAtlas(tok, `Who gave in January ${y}?`);
  const people = peopleOf(r);
  const byId = new Map(people.map(p => [p.donorId, p]));
  ok(`"Who gave in January ${y}?" lists the two January givers`, people.length === 2 && byId.has(mar) && byId.has(tob), { lines: (r.lines || []).map(l => l.line), people });
  const m = byId.get(mar) || {}, t = byId.get(tob) || {};
  ok("each person shows their money in January, never the April gift", centsIn(m.amount) === 7500 && centsIn(t.amount) === 6000 && !/\$500/.test(String(m.amount)), [m.amount, t.amount]);
  ok("and says it is January's", String(m.amount).includes(`in January ${y}`) && String(t.amount).includes(`in January ${y}`), [m.amount, t.amount]);
});
