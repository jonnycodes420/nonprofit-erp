// fleet: "'How much is left on the year-end goal?' fails ... while the Dashboard shows Year-end 2026 at $29,636 of $60,000 (49.4 percent, $30,364 remaining)."
// fixed by: ATLAS-16
// inputs: an active "Year-end <year>" campaign with a $6,000 goal and $1,000 raised, and a draft "Year-end appeal" with no goal; "How much is left on the year-end goal?", "How close are we to the year-end goal?", "What percent of the year-end goal have we raised?" (made-up data in the test's own org)
//
// Two campaigns matched "year-end", so Atlas asked which, or could not read the percent form. A goal question now
// narrows to the campaign that has a goal and answers raised, goal, left and percent, the Home goal card's figures.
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
  const ORG = "org_fleet_w1204a04";
  const tok = await freshOrg(ORG, "Fleet W-1204-Atlas-04 (test)", { sql: FY7 });
  const y = civilDay().slice(0, 4);
  await q(`INSERT INTO campaigns (id,org_id,name,type,status,goal_amount,start_date,end_date) VALUES ('cmp_fl1204a04',$1,$2,'appeal','active',6000,$3::date,$4::date),('cmp_fl1204a04b',$1,'Year-end appeal','appeal','draft',NULL,NULL,NULL)`, [ORG, `Year-end ${y}`, dayOffset(-25), dayOffset(27)]);
  const g = await give(tok, await person(tok, "Clemence Ashdown"), { amount: 1000, date: dayOffset(-2), paymentMethod: "check" });
  await q(`UPDATE gifts SET campaign_id='cmp_fl1204a04' WHERE id=$1 AND org_id=$2`, [g, ORG]);
  const bad = [];
  for (const w of ["How much is left on the year-end goal?", "How close are we to the year-end goal?", "What percent of the year-end goal have we raised?"]) {
    const t0 = performance.now(), l = said(await askAtlas(tok, w))[0] || "", ms = Math.round(performance.now() - t0);
    if (!l.includes("$1,000") || !l.includes("$6,000") || !l.includes("$5,000 left") || !/\(17%\)/.test(l) || ms > 10000) bad.push(`${w} (${ms}ms): ${l}`);
  }
  ok("each goal wording: $1,000 of $6,000, $5,000 left, the percent, within 10 seconds", bad.length === 0, bad);
});
