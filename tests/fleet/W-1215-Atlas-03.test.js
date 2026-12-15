// fleet: "Show me gifts between $10 and $25 this week" listed every gift of the week, its range dropped without a word
// fixed by: ATLAS-25
// inputs: gifts either side of $10 and $25, dated today (made-up data)
//
// server/atlas/giftFilter.js reads the amounts; the `gifts` figure source takes min and max (server/figures/giftRange.js).
"use strict";
const { ok, api } = require("../helpers");
const { civilDay } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");

run(async () => {
  const tok = await freshOrg("org_fleet_w1215a03", "Fleet W-1215-Atlas-03 (test)");
  const d = civilDay(), id = await person(tok, "Tamsin Ferrywell");
  for (const amount of [9.99, 10, 17.5, 25, 25.01, 90]) await give(tok, id, { amount, date: d, paymentMethod: "check" });
  const f = (await api("GET", `/figures/gifts/rows?from=${d}&to=${d}&min=1000&max=2500`, tok)).body || {};
  const l = said(await askAtlas(tok, "Show me gifts between $10 and $25 this week"));
  ok("the figure behind it: three gifts, $52.50, both ends in", f.totalRows === 3 && f.cents === 5250, { n: f.totalRows, c: f.cents });
  ok("Atlas says the same three and the range", /^You received 3 gifts of \$10 to \$25 .*\$52\.50 in all/.test(l) && !/\$90 |\$25\.01|\$9\.99/.test(l), l);
});
