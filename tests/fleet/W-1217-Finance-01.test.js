// fleet: "Finance's gift total $6,808,099.02 against the Donors tab $6,807,866.02: $233.00 apart, every count identical."
// fixed by: FIX-63
// inputs: two living donors and two erased people whose gifts ($208.00 and $25.00) stay on file as money with no name
// FIX-66: the erased gifts are now in no total; both screens name them on the erased line.
//
// Both totals are right and neither said why they differ. Finance, the Donors tab and Atlas now say the same amount, worked
// out once (shared/numbers/allGifts.js erased), and it opens its gifts with no name on them. Red on main: no line, no source.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, run, cents } = require("./lib/org");
const { dayOffset } = require("../clock");

const ORG = "org_fleet_w1217f1";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1217-Finance-01 (test)");
  for (const [name, amount] of [["Corliss Penhale", 500], ["Idony Wrackham", 1250.5]]) await give(tok, await person(tok, name), { amount, date: dayOffset(-40) });
  const get = async p => (await api("GET", p, tok)).body || {};
  const read = async () => {
    const [fin, port, atlas] = [await get("/finance/summary"), await get("/portfolio/officers"), (await api("POST", "/atlas", tok, { text: "What is our lifetime total giving, all time?" })).body || {}];
    return { foot: (fin.ledgerStatus || {}).foot || {}, file: port.file || {}, said: ((atlas.request || {}).lines || []).map(l => l.line).join(" ") };
  };
  const before = await read();
  ok("with nobody erased the two totals are equal and neither screen adds a line", cents(before.foot.total) === 175050 && cents(before.file.file.giving) === 175050 && !before.foot.erased && !before.file.erased, before);

  for (const [name, amount] of [["Tobiah Marlscombe", 208], ["Rosamund Eddowes", 25]]) {
    const id = await person(tok, name);
    await give(tok, id, { amount, date: dayOffset(-60) });
    await q(`UPDATE donors SET name='Erased person', erased_at=NOW() WHERE id=$1 AND org_id=$2`, [id, ORG]);   // as personData.js erasePerson leaves them
  }
  const a = await read(), f = a.foot.erased || {}, d = a.file.erased || {};
  // FIX-66 reverses FIX-63's "Finance's total keeps them": an erased person's gifts are in no total, so Finance and the
  // Donors tab are the same $1,750.50, and both name the $233 on file outside every total, on the erased line only.
  ok("Finance's total is the Donors tab's, and both name the same $233 outside it", cents(a.foot.total) === 175050 && cents(a.file.file.giving) === 175050 && cents(f.amount) === 23300 && cents(d.amount) === 23300, a);
  ok("each says whose gifts they are and that no total counts them", /^is on file outside every total: the gifts of 2 erased people\./.test(f.rest || "") && /on this erased line only/.test(f.rest || "") && f.rest === d.rest, { f, d });
  ok("Atlas's lifetime is Finance's total and says the same", /\$1,750\.50/.test(a.said) && /\$233\.00 is on file outside every total: the gifts of 2 erased people/.test(a.said), a.said);
  const r = await get("/figures/gifts-erased/rows");
  ok("the amount opens its two gifts, footing to the cent, with no name on either", cents(r.value) === 23300 && (r.rows || []).length === 2 && r.rows.reduce((n, x) => n + cents(x.amount), 0) === 23300
    && !/Marlscombe|Eddowes/.test(JSON.stringify(r)) && r.rows.every(x => x.name === "Anonymous gift"), r);
});
