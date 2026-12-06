// fleet: "How much did Fenwick Holdings give on December 5?" returned the lifetime $146,425; truth $150 (six $25 gifts). "How much did we raise today?" returned the fiscal year $57,040.70; truth $0.
// fixed by: ATLAS-18
// inputs: six $25 gifts on one day and an older $1,000 from "Fenwick Holdings, Inc.", nothing today; the two questions, with the day named the way the test's clock names it (made-up data)
//
// A day ("today", "yesterday", "on December 5") and a week are periods (shared/atlasDates.js periodOf); a period
// Atlas can't read is said so (server/atlas/orgTotal.js), never answered with the fiscal year.
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { askAtlas, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const MON = ["January","February","March","April","May","June","July","August","September","October","November","December"];

run(async () => {
  const ORG = "org_fleet_w1206a02";
  const tok = await freshOrg(ORG, "Fleet W-1206-Atlas-02 (test)", { sql: FY7 });
  const f = await person(tok, "Fenwick Holdings, Inc.", { email: "fenwick.holdings@fleet.invalid" });
  const day = dayOffset(-1);
  for (let k = 0; k < 6; k++) await give(tok, f, { amount: 25, date: day, paymentMethod: "check" });
  await give(tok, f, { amount: 1000, date: dayOffset(-60), paymentMethod: "check" });
  const r = await askAtlas(tok, `How much did Fenwick Holdings give on ${MON[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}?`);
  ok("the day's $150 in six gifts, not the lifetime", centsIn(said(r)[0]) === 15000 && /6 gifts/.test(said(r)[0] || ""), said(r));
  const t = await askAtlas(tok, "How much did we raise today?");
  ok("today is $0, said as today", /^Nothing was raised today/.test(said(t)[0] || ""), said(t));
});
