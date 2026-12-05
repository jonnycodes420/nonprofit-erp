// fleet: "How much has Fenwick Holdings given in total?" passed in one wave and failed in another with "Steward has no one named Fenwick Holdings on file." After a Fenwick answer, "How many gifts was that?" returned the fiscal-year count (243, then 245), and "List them" attached to the wrong answer.
// fixed by: ATLAS-17
// inputs: "Fenwick Holdings, Inc." with three gifts; "How much has Fenwick Holdings given in total?" in Atlas and in Ask, then "How many gifts was that?" and "List them" (made-up data in the test's own org)
//
// The short form is matched the same way in Ask (routes/why.js) as in Atlas; a follow-up after one person's total is
// about that person (server/atlas/periodFollow.js personAnswer).
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const nIn = (s, re) => { const m = re.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

run(async () => {
  const ORG = "org_fleet_w1205a04";
  const tok = await freshOrg(ORG, "Fleet W-1205-Atlas-04 (test)", { sql: FY7 });
  const f = await person(tok, "Fenwick Holdings, Inc.", { email: "fenwick.holdings@fleet.invalid" });
  const other = await person(tok, "Ansel Quillfeather");
  for (const [amt, d] of [[300, -30], [600, -60], [900, -90]]) await give(tok, f, { amount: amt, date: dayOffset(d), paymentMethod: "check" });
  for (const d of [-4, -6, -8, -10]) await give(tok, other, { amount: 10, date: dayOffset(d), paymentMethod: "cash" });
  const ask = (await api("POST", "/ask", tok, { text: "How much has Fenwick Holdings given in total?" })).body || {};
  ok("Ask finds Fenwick Holdings, Inc. by its short form", /Fenwick Holdings, Inc\./.test(ask.sentence || "") && !/no one named/.test(ask.sentence || ""), ask.sentence);
  const t1 = await askAtlas(tok, "How much has Fenwick Holdings given in total?");
  ok("Atlas: $1,800 across 3 gifts", /^Fenwick Holdings, Inc\. has given \$1,800 across 3 gifts/.test(said(t1)[0] || ""), said(t1));
  const t2 = await askAtlas(tok, "How many gifts was that?", t1.id);
  ok("\"How many gifts was that?\" is Fenwick's 3, not the org's 7", /^3 gifts from Fenwick Holdings, Inc\./.test(said(t2)[0] || ""), said(t2));
  const t3 = await askAtlas(tok, "List them", t2.id);
  ok("\"List them\" lists Fenwick's three gifts", /^Fenwick Holdings, Inc\.'s gifts, newest first: \$300 on .*\$600 on .*\$900 on /.test(said(t3)[0] || ""), said(t3));
});
