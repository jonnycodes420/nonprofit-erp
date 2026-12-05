// fleet: "Transactions sorted by Amount: the arrow is inverted in both directions, and the $12.50 expense sorts by absolute value while refunds sort by signed value." "Expense Budget Actual YTD is $0 on every row and in total, while the ledger holds a real $12.50 lamp oil expense."
// fixed by: HONEST-7
// inputs: the Transactions sort over a $40 gift, a $25 refund and a $12.50 expense (shared/numbers/ledgerTotals.js byAmount, which Finance.jsx sorts with); Finance → Budgets in the test's own org after a $12.50 expense logged with no account and a $100 gift
//
// HONEST-7 item 4. The sort reads the amount as the row shows it, signed (money in above zero, a refund or money out
// below), and ↓ is largest first. The budget's actuals read the ledger by type, the way revenue does: an expense never
// lands in a revenue row, and a line on no account of its kind is its own row, so the section's total is the ledger's.
// Red on main: the expense sorted as +$12.50, and Budgets had no row for it (Actual $0 everywhere).
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");
const { civilDay } = require("../clock");
const LT = require("../../shared/numbers/ledgerTotals");

run(async () => {
  const rows = [{ id: "gift", type: "income", amount: 40 }, { id: "refund", type: "income", amount: -25 }, { id: "oil", type: "expense", amount: 12.5 }];
  const down = [...rows].sort(LT.byAmount(-1)).map(r => r.id), up = [...rows].sort(LT.byAmount(1)).map(r => r.id);
  ok("↓ is largest first by the signed amount: +$40, −$12.50, −$25", down.join() === "gift,oil,refund", down);
  ok("↑ is the same order reversed", up.join() === "refund,oil,gift", up);

  const ORG = "org_fleet_w1205finance";
  const tok = await freshOrg(ORG, "Fleet W-1205-Finance-01 (test)");
  const today = civilDay();
  const p = await person(tok, "Wilhelmina Tarrant");
  await give(tok, p, { amount: 100, date: today });
  const ex = await api("POST", "/finance/transactions", tok, { date: today, description: "Lamp oil", amount: 12.5, type: "expense" });
  ok("a $12.50 expense is logged with no account", ex.status === 200 || ex.status === 201, [ex.status, ex.body]);
  const b = (await api("GET", `/finance/budgets?year=${today.slice(0, 4)}&basis=calendar`, tok)).body;
  const list = Array.isArray(b) ? b : (b && (b.budgets || b.rows)) || [];
  const un = list.find(r => r.unplaced && r.accountType === "expense");
  ok("Budgets carries the expense on its own row, 'Expenses with no expense account', Actual $12.50", !!un && un.actual === 12.5 && un.accountName === "Expenses with no expense account" && un.variance === -12.5, un || list.slice(0, 3));
  ok("no revenue row's actual holds the expense", list.filter(r => r.accountType === "revenue").every(r => r.actual >= 0), list.filter(r => r.accountType === "revenue").map(r => [r.accountName, r.actual]));
});
