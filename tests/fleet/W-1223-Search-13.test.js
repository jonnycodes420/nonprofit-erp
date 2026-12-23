// fleet: "PARTIAL REFERENCE SEARCH FAILS SILENTLY: G-2F96 returns a generic No matches with no whole-number guidance."
// fixed by: FIX-87
// inputs: a made-up gift's reference, whole and cut to six characters, in global search
//
// Red on main: nothing is said for the part.
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { dayOffset } = require("../clock");

run(async () => {
  const tok = await freshOrg("org_fleet_w1223se13", "Larkhill References (fleet test)");
  await give(tok, await person(tok, "Marlow Tetherby"), { amount: 25, date: dayOffset(0), payment_method: "check" });
  const find = async t => (await api("GET", `/search?q=${encodeURIComponent(t)}`, tok)).body || {};
  for (const part of ["G-2F96", "g-2f96"]) {
    const r = await find(part);
    ok(`"${part}": type the whole reference number`, /type the whole reference number/i.test(JSON.stringify(r)), r);
  }
  ok("a word that isn't a reference says nothing about one", !/whole reference/i.test(JSON.stringify(await find("G-force"))));
});
