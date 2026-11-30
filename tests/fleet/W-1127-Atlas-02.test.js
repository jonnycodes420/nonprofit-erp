// fleet: "a Top 100-off question does not say Top 100 is off or where to turn it on"
// fixed by: ATLAS-13 (the Ask box; POLISH-15 fixed the Atlas panel)
// inputs: with Top 100 turned off, the Atlas panel and the Ask box: "Who is on my Top 100?" (made-up data in the test's own org)
//
// An org with its Top 100 turned off asks "Who is on my Top 100?" in both places the fleet asked: the Atlas panel
// (POST /atlas, POLISH-15) and the Ask box on Home and Reports (POST /ask, ATLAS-13: it never read the switch, so prod
// said "Steward can't answer "top 100" yet."). Both answer with the switch's own off line, which names where to turn it on.
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, run } = require("./lib/org");
const { askAtlas } = require("./lib/atlas");
const { OFF_LINE } = require("../../server/majorGifts/top100Switch");

const ORG = "org_fleet_w1127a02";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1127-Atlas-02 (test)", { sql: `UPDATE orgs SET top100_enabled = false WHERE id = $1` });
  ok("the off line names where to turn it on", /Settings/.test(OFF_LINE || ""), OFF_LINE);
  const box = (await api("POST", "/ask", tok, { text: "Who is on my Top 100?" })).body || {};
  ok("the Ask box says the Top 100 is off and where to turn it on", box.sentence === OFF_LINE, box.sentence);
  const panel = await askAtlas(tok, "Who is on my Top 100?");
  const said = (panel.lines || []).map(l => l.line).join(" ");
  ok("the Atlas panel says the same line", said.includes(OFF_LINE), said);
});
