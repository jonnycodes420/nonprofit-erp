// fleet: "Home Major gifts card 'Closed this FY $0' vs pipeline page 'Closed this FY: Not set'"
// fixed by: HONEST-6
// inputs: Home's Major gifts card and Major Gifts → Pipeline's Closed this FY, the same day (made-up data in the test's own org: an ask marked won this year with no gift linked yet, and one won for a person since deleted)
//
// HONEST-6 item 4. Two sums over the same asks: Home's (a person not deleted; the gift linked, else the amount committed) and
// the board's (anyone; the gift amount only), with two ways to say none ("$0" and "Not set"). One sum and one sentence now
// (shared/numbers/pipeline.js closedThisYear). Red on main: the board said $0 for a $5,000 yes and counted the deleted person's.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { civilDay } = require("../clock");

run(async () => {
  const ORG = "org_fleet_w1201pipe";
  const tok = await freshOrg(ORG, "Fleet W-1201-Pipeline-01 (test)");
  const a = await person(tok, "Isadora Penhallow"), gone = await person(tok, "Lucan Brightwater");
  const day = civilDay();
  await q(`INSERT INTO opportunities (id,org_id,donor_id,name,target_amount,status,proposal_stage,closed_at,created_by,created_by_name)
           VALUES ('op_w1201_a',$1,$2,'Roof campaign',5000,'won','committed',($3::date + time '12:00') AT TIME ZONE 'America/New_York','system:test','test'),
                  ('op_w1201_b',$1,$4,'Library',900,'won','committed',($3::date + time '12:00') AT TIME ZONE 'America/New_York','system:test','test')`, [ORG, a, day, gone]);
  await q(`UPDATE donors SET deleted_at = NOW() WHERE id=$1 AND org_id=$2`, [gone, ORG]);
  const board = (await api("GET", "/pipeline?scope=all", tok)).body || {};
  const dash = (await api("GET", "/major-gifts/dashboard", tok)).body || {};
  const f = board.forecast || {}, c = (dash.tiles || {}).committedThisYear || {};
  ok("Home's figure: $5,000 said yes this fiscal year, one gift (the deleted person's is not counted)", Number(c.amount) === 5000 && c.count === 1, c);
  ok("the pipeline's Closed this FY is the same sum: $5,000, one", Number(f.wonThisPeriod) === 5000 && f.wonCount === 1, f);
  ok("and the same words", f.closedWords === "said yes this fiscal year, 1 gift", f.closedWords);
  await q(`DELETE FROM opportunities WHERE org_id=$1`, [ORG]);
  const none = ((await api("GET", "/pipeline?scope=all", tok)).body || {}).forecast || {};
  ok("nobody yet: one sentence, never 'Not set'", none.wonThisPeriod === 0 && none.closedWords === "Nobody has said yes yet this fiscal year.", none);
});
