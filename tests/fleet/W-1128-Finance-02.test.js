// fleet: "The Annual report says 45 donors for stagewalk FY2026-27 while Year over year says 46 donors for the same year, and fund names still appear in two spellings."
// fixed by: NUMBERS-11
// inputs: Reports → Annual report and Year over year for one fiscal year; the fund list with two spellings of one fund (made-up data in the test's own org)
//
// This year one person gave $100 and one gave $75 that was refunded in full. The Annual report and Year over year both
// say 1 donor (one donor-count rule; a gift refunded in full makes nobody a donor). Two funds, "Scholarship Fund" and
// "Scholarships", are offered once as a merge, one kept and one merged into it, and nothing is merged by itself. Before NUMBERS-11 Year
// over year counted the refunded giver (2 against 1), and the plural was not a look-alike.
"use strict";
const { ok, api, q } = require("../helpers");
const { civilDay } = require("../clock");
const { freshOrg, person, give, run } = require("./lib/org");

const ORG = "org_fleet_w1128f02";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1128-Finance-02 (test)", { sql: `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":1}' WHERE id = $1` });
  const today = civilDay();
  const sch = (await api("POST", "/finance/funds", tok, { name: "Scholarship Fund", restricted: true })).body || {};
  const sch2 = (await api("POST", "/finance/funds", tok, { name: "Scholarships", restricted: true })).body || {};
  const a = await person(tok, "Orla Brindlecombe"), b = await person(tok, "Pell Ashgrove");
  await give(tok, a, { amount: "100.00", date: today, fundId: sch.id });
  const refunded = await give(tok, b, { amount: "75.00", date: today, fundId: sch2.id });
  const rf = await api("POST", `/gifts/${refunded}/refund`, tok, { amount: "75.00", reason: "Given twice by mistake" });
  ok("the fixture: two givers this year, one refunded in full", rf.status === 201 && !!sch.id && !!sch2.id, [rf.status, sch.id, sch2.id]);

  const an = (await api("GET", "/reports/annual", tok)).body || {};
  const yo = (await api("GET", "/reports/year-over-year", tok)).body || {};
  const row = (yo.years || []).find(r => r.from === (an.span || {}).from) || {};
  ok("the Annual report and Year over year both say 1 donor for the same year", an.uniqueDonors === 1 && row.donors === 1, [an.uniqueDonors, row.donors, an.span]);

  const near = (await api("GET", "/finance/funds/near-duplicates", tok)).body || {};
  const g = (near.groups || [])[0] || {};
  const live = await q("SELECT id FROM fin_funds WHERE org_id = $1 AND retired_at IS NULL AND id = ANY($2::text[])", [ORG, [sch.id, sch2.id]]);
  ok("\"Scholarship Fund\" and \"Scholarships\" are offered once as a merge (one keeper, one to merge), and nothing is merged by itself",
    (near.groups || []).length === 1 && [g.keeperId, ...(g.mergeIds || [])].sort().join() === [sch.id, sch2.id].sort().join() && (g.mergeIds || []).length === 1
    && /look like one fund/.test(g.sentence || "") && live.length === 2, [near.groups, live.length]);
});
