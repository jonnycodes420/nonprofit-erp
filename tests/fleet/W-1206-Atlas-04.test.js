// fleet: "Thank Fenwick for me." says "couldn't find Fenwick" while the full name works. "Show me the Smiths." returned the record being viewed (Fenwick).
// fixed by: ATLAS-18
// inputs: "Fenwick Holdings, Inc." and no one named Smith; "Show me the Smiths." asked from Fenwick's record; the short form resolved the way Atlas resolves a name (made-up data)
//
// The name parser reads "Fenwick Holdings, Inc." as "Last, First" (its comma); the short form (server/atlas/shortName.js)
// matches an organisation by the first word of its name. A family no one carries is said so, never the page's record.
// The AI-on read of "Thank Fenwick for me." is tests/atlas16-every-path.test.js §2 (a stand-in model).
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { askAtlas, centsIn } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));

run(async () => {
  const ORG = "org_fleet_w1206a04";
  const tok = await freshOrg(ORG, "Fleet W-1206-Atlas-04 (test)", { sql: FY7 });
  const f = await person(tok, "Fenwick Holdings, Inc.", { email: "fenwick.holdings@fleet.invalid" });
  const SN = require("../../server/atlas/shortName");
  ok("\"Fenwick\" is Fenwick Holdings, Inc.", SN.orgShort("Fenwick", [{ id: f, name: "Fenwick Holdings, Inc." }, { id: "x", name: "Ada Fenwickson" }]).map(p => p.id).join() === f);
  const r = await fetch(require("../helpers").BASE + "/atlas", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify({ text: "Show me the Smiths.", screen: { donorId: f } }) });
  const lines = (((await r.json()).request || {}).lines || []).map(l => String(l.line || ""));
  ok("\"Show me the Smiths.\" on Fenwick's record: No one named Smith, never Fenwick", /^No one named Smith\b/.test(lines[0] || "") && !/Fenwick/.test(lines.join(" ")), lines);
});
