// fleet: "How many thank-you drafts are ready?" answers "214 drafted of 214 gifts". Truth: 170 drafts over 214 gifts. "How much recurring revenue do we have each month?" answers "$0 in 0 gifts" while the same conversation counts "1 plan at $20 a month".
// fixed by: ATLAS-17
// inputs: one person giving twice on one day (one draft, two gifts); a $20 monthly offline plan; "How many thank-you drafts are ready?" then "How much recurring revenue do we have each month?" (made-up data in the test's own org)
//
// Drafts ready are the drafts Acknowledgments lists, said apart from the gifts in them; recurring revenue each month
// is the Recurring page's month (server/atlas/screenCount.js).
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const nIn = (s, re) => { const m = re.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

run(async () => {
  const ORG = "org_fleet_w1205a03";
  const tok = await freshOrg(ORG, "Fleet W-1205-Atlas-03 (test)", { sql: FY7 });
  const p = await person(tok, "Bettina Marrowby");
  for (const amt of [40, 60]) await give(tok, p, { amount: amt, date: dayOffset(0), paymentMethod: "check" });
  const listed = (await api("GET", "/thank-yous", tok)).body.count;
  const r = await askAtlas(tok, "How many thank-you drafts are ready?");
  ok("drafts ready are the drafts listed (1), with the 2 gifts said apart", listed === 1 && nIn(said(r)[0], /^([\d,]+) thank-you drafts? (?:is|are) ready/) === 1 && /2 gifts/.test(said(r)[0] || ""), { listed, lines: said(r) });
  const d = await person(tok, "Dorian Hapsworth");
  await api("POST", `/donors/${d}/offline-plans`, tok, { amount: 20, frequency: "monthly", startDate: dayOffset(-60), method: "check" });
  const m = await askAtlas(tok, "How much recurring revenue do we have each month?", r.id);
  ok("recurring revenue each month is the plan's $20 a month, never $0 in 0 gifts", /\$20 a month/.test(said(m)[0] || "") && !/\$0 in 0 gifts/.test(said(m).join(" ")), said(m));
});
