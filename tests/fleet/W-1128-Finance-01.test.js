// fleet: "Finance Posted plus Waiting plus History gift counts sum to 5,157 against an expected 5,190 after imports, 33 gifts short, while the dollars foot exactly."
// fixed by: NUMBERS-11
// inputs: Finance → Posted, Waiting and History gift counts after imports (a refund in full, a scheduled gift, a person in Trash) (made-up data in the test's own org)
//
// Five gifts this year: two plain, one refunded in full, one scheduled ahead, one of a person moved to Trash. Finance's
// buckets hold the two and the line under them names the other three by kind ("Not in a bucket: 1 gift refunded in
// full …, 5 gifts on file."), each opening its one gift. Before NUMBERS-11 the three were left out with nothing said.
// (Its pair, W-1128-Finance-02, is the Annual report against Year over year.)
"use strict";
const { ok, api } = require("../helpers");
const { civilDay, dayOffset } = require("../clock");
const { freshOrg, person, give, run } = require("./lib/org");

const ORG = "org_fleet_w1128f01";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1128-Finance-01 (test)", { sql: `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":1}' WHERE id = $1` });
  const today = civilDay();
  const [a, b, c, e] = [await person(tok, "Orla Brindlecombe"), await person(tok, "Pell Ashgrove"), await person(tok, "Quill Dunmarrow"), await person(tok, "Rook Tamberlane")];
  await give(tok, a, { amount: "100.00", date: today });
  await give(tok, a, { amount: "40.00", date: today });
  const refunded = await give(tok, b, { amount: "75.00", date: today });
  const rf = await api("POST", `/gifts/${refunded}/refund`, tok, { amount: "75.00", reason: "Given twice by mistake" });
  await give(tok, c, { amount: "250.00", date: dayOffset(35) });
  await give(tok, e, { amount: "60.00", date: today });
  const tr = await api("DELETE", `/donors/${e}`, tok);
  ok("the fixture: five gifts, one refunded in full, one scheduled, one of a person in Trash", rf.status === 201 && tr.status === 200, [rf.status, tr.status]);

  const ls = ((await api("GET", "/finance/summary", tok)).body || {}).ledgerStatus || {};
  const foot = ls.foot || {};
  const part = k => ((foot.parts || []).find(p => p.kind === k) || { n: -1 }).n;
  const inB = (ls.posted || {}).count + (ls.waiting || {}).count + (ls.history || {}).count;
  ok("the buckets hold 2 gifts, and beside them 1 refunded in full, 1 scheduled, 1 of a person in Trash: 5 on file",
    inB === 2 && foot.inBuckets === 2 && part("refunded") === 1 && part("scheduled") === 1 && part("trash") === 1 && foot.onFile === 5, [inB, foot]);
  ok("the line under the buckets says it in words", /^Posted, Waiting to post and History only hold 2 gifts\. Not in a bucket: 1 gift refunded in full/.test(foot.sentence || "") && /5 gifts on file\.$/.test(foot.sentence || ""), foot.sentence);
  for (const k of ["refunded", "scheduled", "trash"]) {
    const o = await api("GET", `/figures/ledger-outside/rows?kind=${k}&measure=count`, tok);
    ok(`"${k}" opens its one gift`, o.status === 200 && ((o.body || {}).rows || []).length === 1, [o.status, o.body && o.body.rows && o.body.rows.length]);
  }
});
