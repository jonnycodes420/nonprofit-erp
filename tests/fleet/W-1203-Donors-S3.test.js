// fleet: Fenwick's first $24,000 gift (Sep 15, 2016) drafted "That makes 6 gifts from you." and the rail said "Gave $24,000 six times in 2026".
// fixed by: SAFE-2
// inputs: a donor whose first gift is $24,000 on Sep 15, 2016 among later gifts of the same amount; Thank-yous > the draft for that gift; the profile rail (made-up donor)
//
// The count is the gifts dated on or before the thanked gift (shared/numbers/giftCount.js giftsUpTo), the draft
// names the gift it thanks, and the rail counts only its named year. tests/thanks1-receipt-vs-thanks.test.js §4
// drives the same shape through the edit door.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");

const ORG = "org_fleet_w1203d03";
run(async () => {
  const tok = await freshOrg(ORG, "Fenwick Trust Friends (fleet test)");
  const D = await person(tok, "Fenwick Oakhollow");
  const days = ["2016-09-15", "2018-09-15", "2020-09-15", "2022-09-15", "2024-09-15", "2026-09-15"];
  const small = ["2017-03-01", "2019-03-01", "2021-03-01", "2023-03-01", "2025-03-01", "2026-03-01", "2026-04-01"];
  const ids = [];
  for (const d of days) { const id = "g_fleet_w1203d03_" + d.replace(/-/g, ""); ids.push(id);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,24000,$4,'cash','system:fleet','fleet')`, [id, ORG, D, d]); }
  for (const d of small) await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ($1,$2,$3,500,$4,'cash','system:fleet','fleet')`, ["g_fleet_w1203d03_s" + d.replace(/-/g, ""), ORG, D, d]);
  await q(`INSERT INTO thank_you_drafts (id,org_id,donor_id,gift_id,body,voice) VALUES ('ty_fleet_w1203d03',$1,$2,$3,'old','default')`, [ORG, D, ids[0]]);
  await api("PUT", `/gifts/${ids[0]}`, tok, { amount: 24000, date: "2016-09-15", type: "cash" });   // the edit door rewrites an unsent draft
  const [t] = await q(`SELECT body FROM thank_you_drafts WHERE id='ty_fleet_w1203d03'`);
  ok("the first gift is thanked as a first gift, never \"That makes 6\"", /first gift, \$24,000 on September 15, 2016/.test(t.body) && !/That makes/.test(t.body), t.body);
  const big = (((await api("GET", `/donors/${D}/room-to-give`, tok)).body || {}).reasons || []).find(r => r.key === "bigGift");
  ok("the rail counts the $24,000 gifts in the year it names: once in 2026", big && /^Gave \$24,000 once in 2026/.test(big.text), big);
});
