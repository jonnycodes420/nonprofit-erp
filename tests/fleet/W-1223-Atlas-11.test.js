// fleet: "ATLAS MONTHLY HEALTH DENIES CANCELED HISTORY: Brief me on our monthly giving health claimed no record of monthly gifts that stopped, while Recurring lists 6 canceled plans."
// fixed by: FIX-87
// inputs: a made-up org with six canceled monthly plans and none running; the fleet's own question, and Who stopped giving monthly?
//
// Red on main: neither answer says six.
"use strict";
const { ok, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { askAtlas } = require("./lib/atlas");
const { dayOffset } = require("../clock");
const ORG = "org_fleet_w1223at11";

run(async () => {
  const tok = await freshOrg(ORG, "Larkhill Monthly (fleet test)");
  const names = ["Marlow Tetherby", "Isolde Fenwright", "Corin Ashdown", "Thea Larkspur", "Emrys Holloway", "Wren Castellan"];
  for (let i = 0; i < names.length; i++) {
    const P = await person(tok, names[i]);
    await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status,canceled_at) VALUES ($1,$2,$3,$4,$5,'month','canceled',$6)`,
      [`rsub_f1223at11_${i}`, ORG, P, `sub_f1223at11_${i}`, 10 + i, dayOffset(-i)]);
  }
  const said = r => (r.lines || []).map(l => [l.line, l.answer && JSON.stringify(l.answer)].filter(Boolean).join(" ")).join(" ");
  for (const text of ["Brief me on our monthly giving health", "Who stopped giving monthly?"]) {
    const s = said(await askAtlas(tok, text));
    ok(`"${text}" says six stopped`, /\b(6|six)\b/i.test(s) && /stopped|canceled/i.test(s) && !/no record of/i.test(s), s.slice(0, 500));
  }
});
