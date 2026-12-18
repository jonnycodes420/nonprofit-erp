// fleet: "Atlas counts include five erased gift records: December 39 vs 34, FY people 93 vs 88, first-time 86 vs 81, No meeting 187 vs Everyone 182."
// fixed by: ERASE-2
// inputs: two people on file and two erased givers, both with a gift today; how many gave this month, this year and for the first time, and who has not been met, each against its list
//
// ERASE-2 item 3. The lower number of each pair was right (TRUTH-2: an erased person is in no count of people, and their
// gifts stay in every money total). Reproduced on staging, 15 Dec: 40 vs 35, 93 vs 88, 86 vs 81, 187 vs 182. Atlas
// reads the figures Home and Reports read, and those leave erased people out. Red on main: Atlas counted 3 givers for 1.
"use strict";
const { api, ok, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { freshOrg, run } = require("./lib/org");
const { erase2Org } = require("../lib/erase2Fixture");
const { assertSurfacesAgree } = require("../lib/surfacesAgree");
const ORG = "org_fleet_w1214eras2";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1214-Erased-02 (test)");
  const f = await erase2Org(ORG, tok);
  const asked = async text => { const r = await api("POST", "/ask", tok, { text }); return (r.body.figures && r.body.figures.value || {}).value; };
  for (const [text, want] of [["How many people gave this month?", 1], ["How many donors gave this year?", 1], ["How many first-time donors this year?", 0]]) {
    const got = await asked(text);
    ok(`Atlas, "${text}": ${want}`, got === want, got);
  }
  // since tomorrow: nobody can have been met, whatever hour this runs (the fixture's meeting is today at 16:00 UTC)
  const cold = await api("GET", `/figures/no-recent-meeting/rows?since=${dayOffset(1)}`, tok);
  const everyone = (await q(`SELECT COUNT(*)::int AS n FROM donors d WHERE d.org_id=$1 AND ${require("../../shared/numbers/everyone").EVERYONE("d")}`, [ORG]))[0].n;
  ok("Everyone is the two people on file", everyone === 2, everyone);
  ok("No meeting is those two, never more than Everyone", cold.status === 200 && cold.body.totalRows === 2 && !f.erased.some(id => JSON.stringify(cold.body).includes(id)), JSON.stringify(cold.body).slice(0, 300));
  const [m] = await q(`SELECT SUM(amount)::float AS m FROM gifts WHERE org_id=$1 AND date=$2`, [ORG, f.today]);
  const raised = await asked("How much have we raised this month?");
  // FIX-66: the books keep the erased people's $75, and no total counts it; Finance names it on its erased line.
  ok("the books keep $115 this month, and the total counts only the $40 of the person on file", m.m === 115 && raised === 40, { m: m.m, raised });
  const sa = await assertSurfacesAgree(ORG, { token: tok, soft: true });
  ok("the truth check agrees on people and gifts", sa.ok, sa.diffs);
});
