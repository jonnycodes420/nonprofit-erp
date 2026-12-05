// fleet: "'Tell me about Fenwick Holdings' fails ('no one named Fenwick Holdings on file') while 'Fenwick Holdings, Inc.' returns a full accurate brief."
// fixed by: ATLAS-16
// inputs: an organisation "Fenwick Holdings, Inc." with one gift; "Tell me about Fenwick Holdings"; then a second organisation "Fenwick Holdings LLC" (made-up data in the test's own org)
//
// A name now matches its short form, ignoring punctuation and Inc/LLC/Foundation; two that read the same are offered
// as a choice, never one picked (server/atlas/orgNames.js).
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
  const ORG = "org_fleet_w1204a06";
  const tok = await freshOrg(ORG, "Fleet W-1204-Atlas-06 (test)", { sql: FY7 });
  const f = await person(tok, "Fenwick Holdings, Inc.", { kind: "organization", email: "fenwick.inc@fleet.invalid" });
  await give(tok, f, { amount: 500, date: dayOffset(-3), paymentMethod: "check" });
  const r = await askAtlas(tok, "Tell me about Fenwick Holdings");
  ok("the short form briefs Fenwick Holdings, Inc.", (r.lines || []).length > 0 && !(r.lines || []).some(l => l.kind === "not_found") && /Fenwick Holdings, Inc\./.test(said(r).join(" ")), said(r));
  await person(tok, "Fenwick Holdings LLC", { kind: "organization", email: "fenwick.llc@fleet.invalid" });
  const r2 = await askAtlas(tok, "Tell me about Fenwick Holdings");
  const opts = (((r2.questions || [])[0] || {}).options || []).map(o => o.label || o.name || "").join(" | ");
  ok("with two, both are offered as a choice", r2.status === "needs_answers" && /Fenwick Holdings, Inc\./.test(JSON.stringify(r2.questions)) && /Fenwick Holdings LLC/.test(JSON.stringify(r2.questions)), { status: r2.status, opts });
});
