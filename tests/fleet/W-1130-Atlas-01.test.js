// fleet: "the shared amount reader reads '$6,345.50' as $6,345"
// fixed by: MONEY-1
// inputs: Atlas prompt: "Odile Pemberton gave $6,345.50" and "how much did we raise from $6,345.50 gifts" (made-up data in the test's own org)
//
// ATLAS-14 found it while building: amountFromWords (shared/atlas.js) had no room for cents after a comma group,
// so "$6,345.50" was $6,345. Every reader of an amount now calls shared/numbers/amount.js. Here Atlas reads a gift
// she says with cents, and the card it readies carries $6,345.50, never $6,345.
"use strict";
const { ok } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { askAtlas } = require("./lib/atlas");

const ORG = "org_fleet_w1130a01";

run(async () => {
  const AT = await import("../../shared/atlas.js");
  ok("the shared reader reads \"$6,345.50\" as 634550 cents", AT.amountFromWords("Odile Pemberton gave $6,345.50") === 634550, AT.amountFromWords("Odile Pemberton gave $6,345.50"));
  ok("and the question's amount to the cent", AT.amountFromWords("how much did we raise from $6,345.50 gifts") === 634550, AT.amountFromWords("how much did we raise from $6,345.50 gifts"));
  const tok = await freshOrg(ORG, "Fleet W-1130-Atlas-01 (test)");
  await person(tok, "Odile Pemberton");
  const r = await askAtlas(tok, "Odile Pemberton gave $6,345.50");
  const said = JSON.stringify(r.lines || []);
  ok("Atlas readies the gift as $6,345.50, never $6,345", /6,345\.50/.test(said) && !/\$6,345(?![.\d])/.test(said), said.slice(0, 600));
});
