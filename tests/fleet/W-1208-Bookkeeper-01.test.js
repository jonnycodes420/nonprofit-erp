// fleet: "Bookkeeper report fund rows sum to 253 vs 249 gifts (+4 rows, dollars foot exactly)."
// fixed by: HONEST-10
// inputs: a $500 gift split $300 / $200 across two funds and a $40 gift to one fund (POST /donors/:id/gifts with fundLines), and the Bookkeeper report's Totals by fund (GET /reports/bookkeeper, byFund, byFundSentence)
//
// HONEST-10 item 3. Not a miscount: a gift split across funds is one row per fund line (MOPUP-2), so it counts once in
// each fund it went to, and the fund counts add to more than the gifts while the dollars, divided, foot exactly. Nothing
// said so. The list now carries one sentence with the numbers that make the difference. Red on main: no byFundSentence.
"use strict";
const { ok, api, civilPlusDays } = require("../helpers");
const { run, freshOrg, person } = require("./lib/org");

const ORG = "org_fleet_w1208bk";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet Bookkeeper Org");
  const pantry = (await api("POST", "/finance/funds", tok, { name: "Food Pantry", restricted: true })).body;
  const shelter = (await api("POST", "/finance/funds", tok, { name: "Shelter", restricted: true })).body;
  const fid = f => f && (f.id || (f.fund && f.fund.id));
  const ada = await person(tok, "Ada Quillfeather");
  const day = civilPlusDays(-2);
  const split = await api("POST", `/donors/${ada}/gifts`, tok, { amount: 500, date: day, payment_method: "check",
    fundLines: [{ fundId: fid(pantry), amount: 300 }, { fundId: fid(shelter), amount: 200 }] });
  const one = await api("POST", `/donors/${ada}/gifts`, tok, { amount: 40, date: day, payment_method: "check", fund_id: fid(pantry) });
  ok("setup: one split gift and one plain gift", split.status < 300 && one.status < 300, [split.status, one.status]);

  const bk = (await api("GET", `/reports/bookkeeper?from=${civilPlusDays(-30)}&to=${civilPlusDays(0)}`, tok)).body || {};
  const rows = (bk.byFund || []).reduce((n, f) => n + f.giftCount, 0);
  ok("the fund counts add to 3 for 2 gifts, and the dollars foot to $540", bk.giftCount === 2 && rows === 3 && bk.totalCents === 54000
    && (bk.byFund || []).reduce((n, f) => n + f.cents, 0) === 54000, { gifts: bk.giftCount, rows, byFund: bk.byFund });
  ok("one sentence under the list says why", /^A gift split across funds is counted in each fund it went to, so these counts add to 3 for 2 gifts \(1 split gift\)\. The dollars are divided, so they add to the total exactly\.$/.test(bk.byFundSentence || ""), bk.byFundSentence);
});
