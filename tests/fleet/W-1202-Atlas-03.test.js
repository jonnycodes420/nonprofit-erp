// fleet: "Average gift $245.59 vs the true $246.66: Atlas divides FY giving by 230 rows instead of 229 gifts (the refund row is still counted as a gift in the divisor)."
// fixed by: ATLAS-15
// inputs: Atlas prompt: "What is our average gift this fiscal year?" (made-up gifts in the test's own org, one refunded in full)
//
// Ask's average counted every row above $0, the gift refunded in full among them. Now the divisor is the gifts the
// Reports average counts (shared/numbers/giftCount.js), and Atlas says the Annual report's average.
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { askAtlas } = require("./lib/atlas");

const ORG = "org_fleet_w1202a03";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1202-Atlas-03 (test)");
  const today = new Date().toISOString().slice(0, 10);
  const a = await person(tok, "Hollis Brandt"), c = await person(tok, "Cornelius Ashby");
  await give(tok, a, { amount: 200, date: today });
  await give(tok, a, { amount: 293.32, date: today });
  const cg = await give(tok, c, { amount: 1110, date: today });
  await api("POST", `/gifts/${cg}/refund`, tok, { amount: 1110, reason: "Card dispute (test)" });
  const annual = (await api("GET", "/reports/annual?yearMode=fiscal", tok)).body;
  const line = (((await askAtlas(tok, "What is our average gift this fiscal year?")).lines || [])[0] || {}).line || "";
  ok("the Annual report's average is $493.32 ÷ 2 = $246.66", Number(annual.avgGift) === 246.66, annual.avgGift);
  ok("Atlas says $246.66, never the refund in the divisor ($164.44)", /\$246\.66/.test(line), line);
});
