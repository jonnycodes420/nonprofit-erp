// fleet: "Finance Transactions 2026 totals row is a stale snapshot: +$58,415.70 shown while its own rows sum to +$58,540.70 (five Dec 1 Fenwick $25 gifts missing from the total). Six readings in Wave 7: it never recomputes on reload, filter change, or year switch; the 2025 totals row computes live and foots exactly, so the 2026 row is specifically stuck."
// fleet: "the Finance Overview Monthly Breakdown November net changed between waves ($29,105.70 to $29,133.20) while the by-month bar still says $29,105.70."
// fixed by: NUMBERS-13 item 1
// inputs: this year's gifts, a $15 refund of one (the real refund route), money logged by hand and an expense (made-up people)
//
// Not a snapshot: the totals row was live and moved with each gift. Refunds are negative income rows; the total took them
// off while each row drew "+-$15", so the rows a person added came to more. shared/numbers/ledgerTotals.js is the one
// rule for a row and the totals row (smoke-walk transactionsFootOnScreen reads the screen itself). The Breakdown's net is
// every ledger line, the bar is gifts only: the $27.50 was a $40 hand-logged line less a $12.50 expense; each now says so.
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { assertSurfacesAgree } = require("../lib/surfacesAgree");
const { civilDay } = require("../clock");

const ORG = "org_fleet_w1201fin";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet Ledger Walk");
  const day = civilDay();
  const who = await person(tok, "Fenwick Oriel");
  const ids = [];
  for (let k = 0; k < 5; k++) ids.push(await give(tok, who, { amount: 25, date: day, paymentMethod: "Check" }));
  const big = await give(tok, who, { amount: 100, date: day, paymentMethod: "Check" });
  const rf = await api("POST", `/gifts/${big}/refund`, tok, { amount: 15, reason: "Asked for part back" });
  await api("POST", "/finance/transactions", tok, { date: day, description: "Bake sale cash", amount: 40, type: "income" });
  await api("POST", "/finance/transactions", tok, { date: day, description: "Lamp oil", amount: 12.5, type: "expense" });
  ok("the refund went through the refund route", rf.status < 300, rf.body);
  const LT = require("../../shared/numbers/ledgerTotals");
  const rows = (await api("GET", `/finance/transactions?year=${day.slice(0, 4)}`, tok)).body;
  const t = LT.ledgerTotals(rows);
  ok("the totals row: $265 in, $15 refunded, $12.50 out, and the refund row reads \"−$15\"", t.inCents === 26500 && t.refundedCents === 1500 && t.outCents === 1250
    && rows.filter(r => LT.lineView(r).kind === "refund").every(r => LT.lineView(r).sign === "−"), t);
  const res = await assertSurfacesAgree(ORG, { token: tok, only: ["numbers13"], soft: true, label: "a refund and a hand-logged line" });
  ok("the totals row, its rows, a key worked by hand and the month close agree to the cent (assertSurfacesAgree numbers13)", res.ok, res.diffs);
});
