// fleet: "Is anything wrong with our recurring giving?" refuses while a plan is past due (the plan card says so).
// fixed by: ATLAS-18
// inputs: an offline $20 monthly plan started 60 days ago with no payment recorded; the question (made-up data)
//
// server/atlas/recurringTrouble.js reads Recurring giving's roster as her: a plan whose status there is Past due.
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { askAtlas, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));

run(async () => {
  const ORG = "org_fleet_w1206a06";
  const tok = await freshOrg(ORG, "Fleet W-1206-Atlas-06 (test)", { sql: FY7 });
  const a = await person(tok, "Dorothea Plumtree");
  const pl = await api("POST", `/donors/${a}/offline-plans`, tok, { amount: 20, frequency: "monthly", startDate: dayOffset(-60), method: "check" });
  const due = (((await api("GET", "/recurring/roster", tok)).body || {}).subs || []).filter(s => s.displayStatus === "past_due");
  const l = said(await askAtlas(tok, "Is anything wrong with our recurring giving?"))[0] || "";
  ok("the past-due plan is named, the count the roster's", pl.status === 201 && due.length === 1 && /^1 recurring plan is past due/.test(l) && /Dorothea Plumtree, \$20 a month/.test(l), { l, due: due.length });
});
