// fleet: "ATLAS-18 briefing parse fails for lapsed donors, major donors, memberships." (each said "I couldn't find lapsed donors in Steward")
// fixed by: ATLAS-25
// inputs: one gift from last year, one large gift this week (made-up data)
//
// Read in code: server/atlas/briefTopics.js. A topic's words are matched before anyone is looked up by name.
"use strict";
const { ok, api } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");

run(async () => {
  const tok = await freshOrg("org_fleet_w1215a01", "Fleet W-1215-Atlas-01 (test)");
  await give(tok, await person(tok, "Cordelia Waneford"), { amount: 75, date: dayOffset(-500), paymentMethod: "check" });
  await give(tok, await person(tok, "Philippa Grandholm"), { amount: 60000, date: dayOffset(-2), paymentMethod: "check" });
  const by = ((await api("GET", "/memberships", tok)).body || {}).byStatus || {};
  for (const [w, want] of [["Brief me on lapsed donors", /Lapsed 12\+ months: 1 person\b.*Cordelia Waneford/], ["Brief me on major donors", /Major donors: 1 has given \$10,000 or more.*Philippa Grandholm/],
    ["Brief me on memberships", new RegExp(`Memberships: Active ${by.active}, Grace ${by.grace}, Lapsed ${by.lapsed}, Cancelled ${by.cancelled}`)]]) {
    const l = said(await askAtlas(tok, w));
    ok(`"${w}": a briefing from its screens, never a person it couldn't find`, want.test(l) && !/couldn't find/.test(l), l);
  }
});
