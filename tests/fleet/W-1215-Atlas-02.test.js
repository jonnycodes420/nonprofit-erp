// fleet: "Brief me on W402 fails." ("I couldn't find W402" with one person on file whose name starts with W402)
// fixed by: ATLAS-25
// inputs: two people whose first word is a code (made-up data)
//
// server/atlas/briefAsk.js and shortName.js leadWord: one word with a number in it is the first word of a name.
"use strict";
const { ok, api } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");

run(async () => {
  const tok = await freshOrg("org_fleet_w1215a02", "Fleet W-1215-Atlas-02 (test)");
  await give(tok, await person(tok, "W402 Permutation Probe"), { amount: 40, date: dayOffset(-2), paymentMethod: "check" });
  await person(tok, "W403 Permutation Probe");
  const l = said(await askAtlas(tok, "Brief me on W402"));
  ok('"Brief me on W402": that person\'s brief, with their $40', /W402 Permutation Probe/.test(l) && /\$40\b/.test(l) && !/W403|couldn't find/.test(l), l);
  const none = said(await askAtlas(tok, "Brief me on W999"));
  ok("a code nobody has is said not found, never someone near", /couldn't find W999/.test(none) && !/Permutation/.test(none), none);
});
