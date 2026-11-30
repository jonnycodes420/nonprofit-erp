// fleet: "'List them' looks only at the immediately preceding answer ... and cannot refer back to an earlier list in the same conversation"
// fixed by: ATLAS-13
// inputs: Atlas prompts in order: "How many LYBUNT donors?", "How much did we raise this fiscal year?", "list them" (made-up data in the test's own org)
//
// The fleet's conversation, AI off (template answers): "How many LYBUNT donors?" (a list of people), then "How much did
// we raise this fiscal year?" (a total, no people), then "list them". Atlas lists the LYBUNT people from two answers
// back and says which question it is listing. Before ATLAS-13: "My last answer had no list…".
"use strict";
const { ok, api } = require("../helpers");
const { civilDay } = require("../clock");
const { freshOrg, person, give, run } = require("./lib/org");
const { askAtlas, peopleOf } = require("./lib/atlas");

const ORG = "org_fleet_w1128at6";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1128-Atlas-T6 (test)", { sql: `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":1}' WHERE id = $1` });
  const prev = Number(civilDay().slice(0, 4)) - 1;
  for (const [n, a] of [["Ottoline Marrowby", 250], ["Peregrine Ashcombe", 90]]) await give(tok, await person(tok, n), { amount: a, date: `${prev}-06-15`, paymentMethod: "check" });
  await give(tok, await person(tok, "Quentin Harrowgate"), { amount: 40, date: civilDay(), paymentMethod: "check" });
  const rep = (await api("GET", "/reports/lybunt", tok)).body || {};
  ok("the fixture: two LYBUNT people on the report", (rep.rows || []).length === 2, (rep.rows || []).length);

  const l1 = await askAtlas(tok, "How many LYBUNT donors?");
  const l2 = await askAtlas(tok, "How much did we raise this fiscal year?", l1.id);
  const l3 = await askAtlas(tok, "list them", l2.id);
  const want = peopleOf(l1).map(p => p.donorId);
  const got = peopleOf(l3).map(p => p.donorId);
  const line = ((l3.lines || []).find(l => l.answer && l.answer.people) || {}).line || "";
  ok("the LYBUNT answer lists its two people", want.length === 2, (l1.lines || []).map(l => l.line));
  ok("\"list them\" after a total lists the LYBUNT answer before it, the same people", got.length === 2 && got.join() === want.join(), { got, want, lines: (l3.lines || []).map(l => l.line) });
  ok("and says which question it lists (\"From your earlier question, \"How many LYBUNT donors\"…\")", /^From your earlier question, "How many LYBUNT donors"/.test(line), line);
});
