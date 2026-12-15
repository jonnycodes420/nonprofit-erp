// fleet: "Show me anonymous gifts this week" answered "I couldn't tell who that was about. Say their name."
// fixed by: ATLAS-25
// inputs: one gift marked anonymous, one not (made-up data)
//
// One rule, shared/numbers/anonymousGifts.js, in the `gifts` figure source (anon) and giftFilter.js.
"use strict";
const { ok, api, q } = require("../helpers");
const { civilDay } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");

run(async () => {
  const tok = await freshOrg("org_fleet_w1215a04", "Fleet W-1215-Atlas-04 (test)");
  const d = civilDay(), id = await person(tok, "Tamsin Ferrywell"), g = await give(tok, id, { amount: 300, date: d, paymentMethod: "check" });
  await give(tok, id, { amount: 45, date: d, paymentMethod: "check" });
  await q(`UPDATE gifts SET anonymous = TRUE WHERE id = $1`, [g]);
  const f = (await api("GET", `/figures/gifts/rows?from=${d}&to=${d}&anon=true`, tok)).body || {}, l = said(await askAtlas(tok, "Show me anonymous gifts this week"));
  ok("the figure behind it: the one marked gift, $300", f.totalRows === 1 && Number(f.value) === 300, { n: f.totalRows, v: f.value });
  ok("Atlas says the same", /^You received 1 anonymous gift .*\$300 in all/.test(l), l);
});
