// fleet: "Brief me on our fundraising" and "Give me a briefing on our donors" refuse while "Give me a briefing." answers. "Donor count, December total, overdue count in one answer" and "Which was better and by how much?" after two figures are refused whole.
// fixed by: ATLAS-18
// inputs: two givers, gifts in two months; the four questions, the comparison after "How much did we raise in <month>?" and "And in <month>?" (made-up data)
//
// server/atlas/briefing.js: a topic narrows the briefing to its facets; a question in parts with no question word is
// split into facets; server/atlas/compareTwo.js compares the two figures already said.
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { askAtlas, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const MON = ["January","February","March","April","May","June","July","August","September","October","November","December"];

run(async () => {
  const ORG = "org_fleet_w1206a05";
  const tok = await freshOrg(ORG, "Fleet W-1206-Atlas-05 (test)", { sql: FY7 });
  const a = await person(tok, "Perpetua Gallowglass"), b = await person(tok, "Ignatius Fernhollow");
  // Two different months on every day of the year: 45 and 75 days ago were both October on Dec 15. m2 is the 15th of the month before m1's.
  const m1 = dayOffset(-45), [y1, n1] = m1.split("-").map(Number), m2 = `${n1 === 1 ? y1 - 1 : y1}-${String(n1 === 1 ? 12 : n1 - 1).padStart(2, "0")}-15`;
  await give(tok, a, { amount: 400, date: m1, paymentMethod: "check" });
  await give(tok, b, { amount: 250, date: m2, paymentMethod: "check" });
  const f = said(await askAtlas(tok, "Brief me on our fundraising"));
  ok("a briefing on fundraising briefs its money facets", f.some(l => /^Money this fiscal year: \$/.test(l)) && !f.some(l => /couldn't find/.test(l)), f);
  const d = said(await askAtlas(tok, "Give me a briefing on our donors"));
  ok("a briefing on donors starts with the Donors tab's count", d.some(l => /^Donors: 2 on the Donors tab/.test(l)) && !d.some(l => /couldn't find/.test(l)), d);
  const p = said(await askAtlas(tok, "Donor count, December total, overdue count in one answer"));
  ok("three facets, one line each", p.some(l => /^Donors: 2 /.test(l)) && p.some(l => /^Money in Dec \d{4}/.test(l)) && p.some(l => /^Overdue tasks: /.test(l)), p);
  const q1 = await askAtlas(tok, `How much did we raise in ${MON[Number(m1.slice(5, 7)) - 1]} ${m1.slice(0, 4)}?`);
  const q2 = await askAtlas(tok, `And in ${MON[Number(m2.slice(5, 7)) - 1]} ${m2.slice(0, 4)}?`, q1.id);
  const c = said(await askAtlas(tok, "Which was better and by how much?", q2.id))[0] || "";
  ok("both figures and the $150 difference", m1.slice(0, 7) !== m2.slice(0, 7) && /^Better: \$400 .* against \$250 .* The difference is \$150/.test(c), c);
});
