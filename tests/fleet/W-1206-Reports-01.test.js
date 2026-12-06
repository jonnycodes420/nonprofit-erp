// fleet: "Reports > Board dashboard 'Make the board deck': clicked three times across Waves 27 and 28 ... shows 'Making the deck...' then reverts, with no dialog, download, toast or saved report." and "an Oct to Dec deck cannot be produced at all"
// fixed by: SAFE-5
// inputs: Make the board deck (GET /board-deck/pdf) and the board pack's "This quarter so far" (period=quarter_so_far)
//
// The deck answered 200 on staging every time; the button said nothing on screen and swallowed errors. Now it says
// "Downloaded …" with an Open it link, or the failure in words (client/src/lib/downloadFile.js). The period picker
// gains This quarter so far. Red on main: the period was ignored (the pack was the last full quarter) and the
// screen had no outcome line.
"use strict";
const fs = require("fs"), path = require("path");
const { api, ok, BASE } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

const ORG = "org_fleet_w1206r1";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1206-Reports-01 (test)");
  const r = await fetch(BASE + "/board-deck/pdf", { headers: { authorization: "Bearer " + tok } });
  const head = Buffer.from(await r.arrayBuffer()).slice(0, 5).toString();
  const src = fs.readFileSync(path.join(__dirname, "../../client/src/components/Dashboards.jsx"), "utf8");
  ok("Make the board deck makes a PDF and the screen says what happened", r.status === 200 && head === "%PDF-" && /board-deck-said/.test(src) && /downloadFile\(/.test(src), { status: r.status, head });
  const pk = await api("GET", "/board-pack?period=quarter_so_far", tok);
  ok("the board pack makes This quarter so far (an Oct to Dec deck)", pk.status === 200 && pk.body.period && /, so far \(to /.test(pk.body.period.label || ""), pk.body && pk.body.period);
});
