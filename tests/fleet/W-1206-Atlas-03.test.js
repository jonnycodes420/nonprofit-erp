// fleet: "Which donors gave more than $1,000 in their lifetime?" and the same at $100 answer "Nobody on file matches" while at least 7 people qualify. "At least $1,000" counts rows ("15 people" = 9 people in 15 rows). "Over $2,000" without "lifetime" drops someone at $2,825 lifetime. "List our top 5 donors by lifetime giving." and "Rank our donors by lifetime giving, top 5." answer the Everyone count (135); "Who are our top 5 donors?" ranks by this fiscal year.
// fixed by: ATLAS-18
// inputs: one giver at $2,825 lifetime in two gifts ($1,825 + $1,000), one at $1,200 in four gifts, one at $90; the brief's six wordings (made-up data)
//
// Read in code (server/atlas/donorRank.js) from the Donors page's Lifetime filter and sort, one row per person.
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { askAtlas, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const nIn = (s, re) => { const m = re.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

run(async () => {
  const ORG = "org_fleet_w1206a03";
  const tok = await freshOrg(ORG, "Fleet W-1206-Atlas-03 (test)", { sql: FY7 });
  const h = await person(tok, "Hollis Brackenbury"), b = await person(tok, "Bettina Marrowby"), c = await person(tok, "Cyril Tenpenny");
  await give(tok, h, { amount: 1825, date: dayOffset(-200), paymentMethod: "check" });
  await give(tok, h, { amount: 1000, date: dayOffset(-10), paymentMethod: "check" });
  for (let k = 0; k < 4; k++) await give(tok, b, { amount: 300, date: dayOffset(-20 - k), paymentMethod: "check" });
  await give(tok, c, { amount: 90, date: dayOffset(-3), paymentMethod: "check" });
  const n = async w => nIn(said(await askAtlas(tok, w))[0], /^([\d,]+) (?:person has|people have)/);
  ok("more than $1,000 in their lifetime: 2 people", await n("Which donors gave more than $1,000 in their lifetime?") === 2);
  ok("more than $100 in their lifetime: 2 people", await n("Which donors gave more than $100 in their lifetime?") === 2);
  ok("at least $1,000: 2 people (never 6 gift rows)", await n("Which donors gave at least $1,000?") === 2);
  const o = said(await askAtlas(tok, "Which donors gave over $2,000?"))[0] || "";
  ok("over $2,000 keeps Hollis ($2,825 lifetime, largest gift $1,825) and says its filter", /^1 person has lifetime giving over \$2,000/.test(o) && /Hollis Brackenbury/.test(o), o);
  for (const w of ["List our top 5 donors by lifetime giving.", "Rank our donors by lifetime giving, top 5.", "Who are our top 5 donors?"]) {
    const l = said(await askAtlas(tok, w))[0] || "";
    ok(`"${w}" ranks by lifetime: Hollis, Bettina, Cyril`, /by lifetime giving/.test(l) && /1\. Hollis Brackenbury \(\$2,825\), 2\. Bettina Marrowby \(\$1,200\), 3\. Cyril Tenpenny \(\$90\)/.test(l), l);
  }
});
