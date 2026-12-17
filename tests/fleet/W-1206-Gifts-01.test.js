// fleet: "$1,000,000 (Wave 10), $500,000 (Wave 12) and $750,000 (Wave 14) gifts all saved silently with no warning on three entry paths. $750,000 is 31x the org's largest real gift ($24,000). The Dec 4 night saw an outlier confirmation dialog; none appeared tonight."
// fixed by: SAFE-5
// inputs: an org whose largest gift is $24,000 (twelve gifts), then $750,000 to a new person by Record a gift's + New person
//
// The far-outside rule (shared/numbers/giftOutlier.js) asked only about a person who already had gifts, so a new person
// (and the walker's fresh people) passed silently. Now an org with a pattern (ten gifts or more) asks about any gift 10
// times its largest (ORG_TIMES; SAFE-6 corrected the 25 this line said). Red on main: 201, the person and the $750,000 written.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { civilDay } = require("../clock");

const ORG = "org_fleet_w1206g1";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1206-Gifts-01 (test)");
  const amounts = [40, 55, 75, 100, 120, 250, 300, 500, 800, 1200, 10000, 24000];
  for (let i = 0; i < amounts.length; i++) await give(tok, await person(tok, `Pattern Person${String.fromCharCode(65 + i)}`), { amount: amounts[i], date: "2026-05-1" + (i % 9) });
  const n = async () => Number((await q(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1`, [ORG]))[0].n);
  const r = await api("POST", "/gifts/new-person", tok, { person: { firstName: "Pellam", lastName: "Newgrave" }, amount: "750000", date: civilDay(), type: "cash" });
  ok("$750,000 to a new person asks \"This is far larger than this organization's usual large gift ($10,000). Save anyway?\" and writes nothing",
    r.status === 409 && r.body.code === "far_outside" && /^This is far larger than this organization's usual large gift \(\$10,000\)\. Save anyway\?$/.test(r.body.sentence || "") && (await n()) === 12, { status: r.status, body: r.body });
});
