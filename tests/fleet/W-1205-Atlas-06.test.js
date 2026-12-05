// fleet: Summary questions refused: "Give me a Monday morning briefing: donors, money this month, overdue tasks, thank-yous waiting." / "Give me a briefing" / "How are we doing?" / "What changed this week?" (placeholder). "How many tasks are overdue, and how many thank-yous are waiting?" drops the second facet.
// fixed by: ATLAS-17
// inputs: two people, gifts this week, one overdue task; the four questions above and the two-part question (made-up data in the test's own org)
//
// A briefing is the facets Atlas already answers, assembled (server/atlas/briefing.js); "What changed this week?" is
// each kind's figure over the last seven days (server/atlas/weekChanges.js).
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const nIn = (s, re) => { const m = re.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

run(async () => {
  const ORG = "org_fleet_w1205a06";
  const tok = await freshOrg(ORG, "Fleet W-1205-Atlas-06 (test)", { sql: FY7 });
  const a = await person(tok, "Ansel Quillfeather"), b = await person(tok, "Bettina Marrowby");
  await give(tok, a, { amount: 900, date: dayOffset(0), paymentMethod: "check" });
  await give(tok, b, { amount: 75, date: dayOffset(0), paymentMethod: "cash" });
  await api("POST", "/tasks", tok, { title: "Call Ansel", due: dayOffset(-3), type: "call", donorId: a });
  const m = await askAtlas(tok, "Give me a Monday morning briefing: donors, money this month, overdue tasks, thank-yous waiting.");
  const want = ["Donors: ", "Money this month: ", "Overdue tasks: 1 task overdue", "Thank-yous waiting: 2 gifts", "Who to call first: "];
  ok("the Monday briefing has each facet asked for, then who to call first", want.every(w => said(m).some(l => l.startsWith(w))), said(m));
  for (const w of ["Give me a briefing", "How are we doing?"]) {
    const r = await askAtlas(tok, w);
    ok(`"${w}" is a briefing, not a refusal`, /^Here's where things stand/.test(said(r)[0] || "") && said(r).some(l => l.startsWith("Lapsed (LYBUNT): ")), said(r));
  }
  const two = await askAtlas(tok, "How many tasks are overdue, and how many thank-yous are waiting?");
  ok("the two-part question answers both", said(two).some(l => /^Overdue tasks: 1 task overdue/.test(l)) && said(two).some(l => /^Thank-yous waiting: 2 gifts/.test(l)), said(two));
  const wk = await askAtlas(tok, "What changed this week?");
  ok("\"What changed this week?\" says the week's gifts, $975, and the people added", /^In the last seven days/.test(said(wk)[0] || "") && /2 gifts recorded, \$975/.test(said(wk)[0] || "") && /2 people added/.test(said(wk)[0] || ""), said(wk));
});
