// fleet: signing out and in again showed the last Atlas answer still on the panel
// fixed by: ATLAS-25
// inputs: one ask, a sign-out, a sign-in (made-up data)
//
// server/atlas/conversation.js: the conversation is the asks made since this sign-in.
"use strict";
const { ok, api, login } = require("../helpers");
const { civilDay } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run, PASSWORD } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");

run(async () => {
  const tok = await freshOrg("org_fleet_w1215a08", "Fleet W-1215-Atlas-08 (test)");
  const conv = async t => (((await api("GET", "/atlas/conversation", t)).body || {}).requests || []).length;
  await askAtlas(tok, `How much did we raise on ${civilDay()}?`);
  const before = await conv(tok);
  await api("POST", "/auth/logout", tok, {});
  const again = await login("org_fleet_w1215a08@fleet.test", PASSWORD), after = await conv(again);
  ok("the same sign-in keeps its conversation", before === 1, before);
  ok("the next sign-in starts an empty one", after === 0, after);
});
