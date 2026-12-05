// fleet: "Who is our biggest donor?" in the walk org: "the lifetime-ranking path substitutes the Everyone count (135) or refuses ('couldn't find our biggest donor, add them first')" while "Fenwick Holdings, Inc., $146,375 lifetime, 96 gifts" tops the Donors page. "Atlas's organization filter matches only 2 records ... and excludes Fenwick and Wrenfield Boatworks entirely."
// fixed by: ATLAS-17
// inputs: "Fenwick Holdings, Inc." added by hand with no kind, the largest lifetime giver; a person who gave less; "Who is our biggest donor?" (made-up data in the test's own org)
//
// Read in code (server/atlas/biggestDonor.js) from the Donors page's Lifetime sort, people and organizations ranked
// together; one organization rule (shared/numbers/isOrganization.js) counts a record with no kind by its name.
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const nIn = (s, re) => { const m = re.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

run(async () => {
  const ORG = "org_fleet_w1205a02";
  const tok = await freshOrg(ORG, "Fleet W-1205-Atlas-02 (test)", { sql: FY7 });
  const f = await person(tok, "Fenwick Holdings, Inc.", { email: "fenwick.holdings@fleet.invalid" });
  const a = await person(tok, "Ada Pennyworth");
  for (const d of [-40, -80]) await give(tok, f, { amount: 2000, date: dayOffset(d), paymentMethod: "check" });
  await give(tok, a, { amount: 900, date: dayOffset(-5), paymentMethod: "check" });
  const r = await askAtlas(tok, "Who is our biggest donor?");
  ok("Fenwick Holdings, Inc. is named first with its $4,000 lifetime", /^Your biggest donor by lifetime giving is Fenwick Holdings, Inc\.: \$4,000/.test(said(r)[0] || "") && !(r.lines || []).some(l => l.kind === "not_found"), said(r));
  const ORGQ = require("../../shared/numbers/isOrganization");
  const [k] = await q(`SELECT ${ORGQ.IS_ORGANIZATION("d")} AS org FROM donors d WHERE id=$1`, [f]);
  ok("the organization rule counts Fenwick (no kind stated) as an organization", k && k.org === true, k);
});
