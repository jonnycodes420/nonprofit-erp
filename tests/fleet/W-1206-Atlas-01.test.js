// fleet: "What is our lifetime total giving, all time?" answered "$180,700.70 in 290 gifts" eleven times over about seven hours. Truth on Donors, Finance and both exports: $180,670.70 in 290 gifts. "Tell me more says the answer had no rows to show."
// fixed by: ATLAS-18
// inputs: two gifts, one refunded $30 in part; "What is our lifetime total giving, all time?" then "Tell me more" (made-up data in the test's own org)
//
// Ask's query plan summed gifts above zero and never took the refund row off. Now read in code (server/atlas/
// lifetimeTotal.js) from shared/numbers/allGifts.js, the function Finance's All gifts on file reads, and it opens its rows.
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { askAtlas, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));

run(async () => {
  const ORG = "org_fleet_w1206a01";
  const tok = await freshOrg(ORG, "Fleet W-1206-Atlas-01 (test)", { sql: FY7 });
  const a = await person(tok, "Orla Quickthorn");
  const g = await give(tok, a, { amount: 500, date: dayOffset(-9), paymentMethod: "check" });
  await give(tok, a, { amount: 170.7, date: dayOffset(-4), paymentMethod: "check" });
  await api("POST", `/gifts/${g}/refund`, tok, { amount: 30, reason: "Charged twice", date: dayOffset(-9) });
  const fin = ((await api("GET", "/finance/summary", tok)).body.ledgerStatus || {}).all || {};
  const r = await askAtlas(tok, "What is our lifetime total giving, all time?");
  ok("the lifetime total is Finance's ($640.70 in 2 gifts), the refund taken off", fin.cents === 64070 && centsIn(said(r)[0]) === fin.cents && /in 2 gifts/.test(said(r)[0] || ""), { line: said(r), fin });
  const m = await askAtlas(tok, "Tell me more", r.id);
  ok("Tell me more opens the gifts behind it", /^Behind that \$640\.70/.test(said(m)[0] || ""), said(m));
});
