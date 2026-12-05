// fleet: "Cornelius Ambersmith shows $1,125 this fiscal year against $1,110 lifetime in Atlas's own answer."
// fixed by: ATLAS-17
// inputs: one person giving $1,000 and $25 on one day, $15 refunded, then $100; "How much has Corvin Ambersley given this fiscal year?" (made-up data in the test's own org)
//
// The fiscal-year total netted the refund but the gifts listed under it did not show it. The listing now names the
// refund and is shown only when it foots to the total (server/atlas/grounded.js).
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const nIn = (s, re) => { const m = re.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

run(async () => {
  const ORG = "org_fleet_w1205a05";
  const tok = await freshOrg(ORG, "Fleet W-1205-Atlas-05 (test)", { sql: FY7 });
  const c = await person(tok, "Corvin Ambersley");
  const g1 = await give(tok, c, { amount: 1000, date: dayOffset(-8), paymentMethod: "check" });
  await give(tok, c, { amount: 25, date: dayOffset(-8), paymentMethod: "check" });
  const rf = await api("POST", `/gifts/${g1}/refund`, tok, { amount: 15, reason: "Charged twice", date: dayOffset(-8) });
  await give(tok, c, { amount: 100, date: dayOffset(-7), paymentMethod: "cash" });
  const r = await askAtlas(tok, "How much has Corvin Ambersley given this fiscal year?");
  const line = said(r)[0] || "";
  const sum = [...line.replace(/^[^:]*:/, "").replace(/\. Lifetime:.*$/, "").matchAll(/(less a )?\$([\d,]+)/g)].reduce((x, m) => x + (m[1] ? -1 : 1) * Number(m[2].replace(/,/g, "")), 0);
  ok("the fiscal year is $1,110, the gifts listed foot to it with the $15 refund, and the lifetime is $1,110", rf.status === 201 && /gave \$1,110 in/.test(line) && sum === 1110 && /less a \$15 refund/.test(line) && /Lifetime: \$1,110/.test(line), { line, sum });
});
