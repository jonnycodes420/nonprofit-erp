// fleet: "Who gave this year?" said "each person ... counted once" over a list naming one person three times with
//        different amounts; the same on "Who haven't we met with in 90 days?"
// fixed by: ATLAS-26
// inputs: one person filed as three records (one name, one email), one person with three gifts, two people who only share a name
//
// server/atlas/onePerson.js: one row per person, their total, a count of gifts.
"use strict";
const { ok, api } = require("../helpers");
const CLOCK = require("../clock");
const { askAtlas, peopleOf, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");

run(async () => {
  const tok = await freshOrg("org_fleet_w1215a10", "Fleet W-1215-Atlas-10 (test)");
  const today = CLOCK.civilDay(), email = "ledger.marsh@fleet.invalid";
  const filed = [];
  for (const amounts of [[300, 200], [150], [50]]) { const id = await person(tok, "Ledger Marshwood", { email }); filed.push(id); for (const a of amounts) await give(tok, id, { amount: a, date: today }); }
  const three = await person(tok, "Wren Tolliver"); for (const a of [10, 20, 30]) await give(tok, three, { amount: a, date: today });
  const namesakes = []; for (const e of ["a.hale@fleet.invalid", "b.hale@fleet.invalid"]) { const id = await person(tok, "Robin Hale", { email: e }); namesakes.push(id); await give(tok, id, { amount: 5, date: today }); }
  const r = await askAtlas(tok, "Who gave this year?"), people = peopleOf(r), list = (r.lines || []).map(l => l.answer).find(a => a && a.people) || {};
  const marsh = people.filter(p => /^Ledger Marshwood/.test(p.name)), wren = people.filter(p => p.name === "Wren Tolliver"), text = p => `${p.amount} ${p.reason}`;
  ok("one person filed as three records is one row", marsh.length === 1 && filed.includes(marsh[0].donorId), people);
  ok("that row is their total and their gifts, and says how it is filed", marsh[0] && centsIn(marsh[0].amount) === 70000 && /4 gifts/.test(marsh[0].amount) && /filed as 3 records/.test(text(marsh[0])), marsh);
  ok("a person with three gifts is one row: $60 in 3 gifts", wren.length === 1 && centsIn(wren[0].amount) === 6000 && /3 gifts/.test(wren[0].amount), wren);
  ok("two people who only share a name stay two rows", namesakes.every(id => people.some(p => p.donorId === id)), people);
  ok("and each of them says which one they are", /a\.hale@/.test(text(people.find(p => p.donorId === namesakes[0]))) && /b\.hale@/.test(text(people.find(p => p.donorId === namesakes[1]))), people);
  ok("the list counts its own rows, and the answer says why the two counts differ", list.count === people.length && people.length === 4 && /^6 people gave/.test(r.lines[0].line) && /4 people/.test(r.lines[0].line), { count: list.count, line: r.lines[0].line });
  const sum = people.reduce((n, p) => n + centsIn(p.amount), 0), raised = (await api("POST", "/ask", tok, { text: "How much did we raise this year?" })).body;
  ok("the rows foot to what was raised", sum === 77000 && Math.round(raised.figures.value.value * 100) === sum, { sum, raised: raised.sentence });
  const top = peopleOf(await askAtlas(tok, "Who are our top 2 donors this year?"));
  ok("a top 2 is two people", top.length === 2 && /^Ledger/.test(top[0].name) && top[1].donorId === three, top);
  // Ask's query layer (the model's plans, "who haven't we met with" among them), replayed so no model is needed: people, and gifts.
  for (const [what, entity] of [["a list of people", "people"], ["a list read from gift rows", "gifts"]]) {
    const a = (await api("POST", "/ask", tok, { qplan: { entity, measure: { fn: "count", field: null }, where: [], related: [], list: true, limit: 10 } })).body, rows = a.people || [];
    const of = n => rows.filter(p => p.name === n);
    ok(`${what} has each person once, with their total`, rows.length === 4 && a.peopleCount === 4 && of("Ledger Marshwood").length === 1 && of("Ledger Marshwood")[0].cents === 70000 && of("Wren Tolliver").length === 1 && of("Wren Tolliver")[0].cents === 6000, rows);
  }
  // The lists compare people on a shared email, phone or address only (findPairs sure: true). Those are all of Data Health's high pairs.
  const DH = require("../../server/dataHealth/dataHealth"), { nearDuplicate: near } = await import("../../shared/nearNames.js");
  const P = (id, name, x = {}) => ({ id, org_id: "o", name, gift_count: 1, first_gift_date: today, last_gift_date: today, ...x });
  const home = { address: "12 Lantern Row", city: "Midway", state: "KY", zip: "40347" };
  const folk = [P("a", "Ada Marsh", { email: "ada.marsh@fleet.invalid" }), P("b", "Ada Marsh", { email: "ada.marsh@fleet.invalid" }), P("c", "Bo Teller", { phone: "859-555-0142" }), P("d", "Bo Teller", { phone: "(859) 555-0142" }),
    P("e", "Cy Penn", home), P("f", "Cy Penn", home), P("g", "Di Roe", { email: "g@f.invalid" }), P("h", "Di Roe", { email: "h@f.invalid" }), P("i", "Ed Vane", { household_id: "hh" }), P("j", "Ed Vane", { household_id: "hh" })];
  const keys = o => DH.findPairs(folk, { orgId: "o", near, ...o }).pairs.filter(x => x.confidence === "high").map(x => x.key).sort().join();
  ok("the quick comparison finds every high pair Data Health does", keys({ sure: true }) === keys({}) && keys({}).split(",").length === 3, { sure: keys({ sure: true }), all: keys({}) });
  const opened = await api("GET", `/atlas/actions/${r.lines[0].id}/list`, tok);
  ok("Open list opens the same rows", opened.status === 200 && opened.body.count === people.length, opened.body);
});
