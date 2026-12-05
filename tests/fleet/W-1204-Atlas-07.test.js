// fleet: "'How many gifts was that?' after a November answer returned the fiscal-year count 236."
// fixed by: ATLAS-16
// inputs: three gifts in one past month and two in another; "How much did we raise in <month> <year>?", then "How many gifts was that?" and "List them" (made-up data in the test's own org)
//
// The follow-up was read fresh, so it counted the fiscal year. It now counts the gifts behind the last answer, in
// that answer's period, and says which period it used (server/atlas/periodFollow.js).
"use strict";
const bcrypt = require("bcryptjs");
const { ok, api, q, login, BASE } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run, PASSWORD } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const nIn = (s, re) => { const m = re.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

run(async () => {
  const ORG = "org_fleet_w1204a07";
  const tok = await freshOrg(ORG, "Fleet W-1204-Atlas-07 (test)", { sql: FY7 });
  const day = dayOffset(-40), other = dayOffset(-75);
  for (const [n, a] of [["Ines Harrowgate", 40], ["Piet Calloway", 25.5], ["Rosalind Ebb", 120]]) await give(tok, await person(tok, n), { amount: a, date: day, paymentMethod: "check" });
  for (const [n, a] of [["Tobiah Wence", 35], ["Ulla Brightmere", 60]]) await give(tok, await person(tok, n), { amount: a, date: other, paymentMethod: "check" });
  const month = ["January","February","March","April","May","June","July","August","September","October","November","December"][Number(day.slice(5, 7)) - 1];
  const t1 = await askAtlas(tok, `How much did we raise in ${month} ${day.slice(0, 4)}?`);
  const t2 = said(await askAtlas(tok, "How many gifts was that?", t1.id))[0] || "";
  ok(`"How many gifts was that?" counts that month's 3 gifts and says the period`, nIn(t2, /^([\d,]+) gifts? made up/) === 3 && /the same period/.test(t2), { t1: said(t1), t2 });
  const t3 = said(await askAtlas(tok, "List them", t1.id))[0] || "";
  ok(`"List them" lists that period's givers and says the period`, /^Behind that \$185\.50/.test(t3) && /The period is my last answer's/.test(t3), t3);
});
