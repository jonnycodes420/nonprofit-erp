// fleet: "How much did Harborlight raise this year?" in the walk org: "You raised $56,990.70 this year (Jul 2026 to Jun 2027)', with a green checkmark ... Harborlight is never mentioned."
// fixed by: ATLAS-17
// inputs: a second org on Steward named "Brindlecombe Youth Collective"; in this org one gift; "How much did Brindlecombe raise this year?" (made-up data in the test's own org)
//
// A question naming another org on Steward is answered for the signed-in org only, saying so, and never checked done
// (server/atlas/otherOrg.js). No other org's figure is read.
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const nIn = (s, re) => { const m = re.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

run(async () => {
  const ORG = "org_fleet_w1205a01", NAME = "Fleet W-1205-Atlas-01 (test)";
  const tok = await freshOrg(ORG, NAME, { sql: FY7 });
  await freshOrg("org_fleet_w1205a01b", "Brindlecombe Youth Collective");
  const p = await person(tok, "Ilse Varnworth");
  await give(tok, p, { amount: 250, date: dayOffset(-3), paymentMethod: "check" });
  const r = await askAtlas(tok, "How much did Brindlecombe raise this year?");
  const all = said(r).join(" ");
  ok("the answer names the signed-in org on every line and is not checked done", said(r).length > 0 && said(r).every(l => l.includes(NAME)) && !(r.lines || []).some(l => l.state === "done"), said(r));
  ok("it says it can only answer for this org, and the figure is this org's $250", /I can only answer for/.test(all) && /\$250\b/.test(all), all);
});
