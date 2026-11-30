// fleet: "card $720,749 from 654 transactions vs dialog on-books $745,561.13, transactions in $745,479, difference $82.13. Tonight the $82.13 is named as card fees donors covered on 4 gifts whose ledger rows foot exactly."
// fixed by: NUMBERS-10
// inputs: Finance → a fund card, then its dialog, then Transactions filtered to the fund (a covered card fee among the gifts) (made-up data in the test's own org)
//
// One fund: a plain $300 gift, a $26.06 card gift whose donor covered $1.06 (posted at the charge, as recordGift
// does), a $51.81 gift whose $1.81 fee row was posted before the fee (the old seed's way), $40 of income and a $120
// expense. The fund card, its dialog, Transactions (every year, filtered to the fund) and Finance's fund balances all
// say $296.06, "in" agrees on the card, the dialog and the list, and the card says covered fees are in ($1.06) and names
// the $1.81 left out. Before NUMBERS-10 the card and the dialog used two definitions and two row sets.
"use strict";
const { ok, api, q } = require("../helpers");
const { civilDay } = require("../clock");
const { freshOrg, person, run, cents } = require("./lib/org");

const ORG = "org_fleet_w1122ff7";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1122-Finance-F7 (test)");
  const today = civilDay();
  const pid = await person(tok, "Odile Farrant");
  const give = async amount => { const g = await api("POST", `/donors/${pid}/gifts`, tok, { type: "cash", paymentMethod: "Card", amount, date: today });
    return g.body && (g.body.id || (g.body.gift && g.body.gift.id)); };
  const plain = await give(300), atCharge = await give(26.06), beforeFee = await give(51.81);
  const [{ fund_id: gen }] = await q(`SELECT fund_id FROM gifts WHERE id=$1`, [plain]);
  await q(`UPDATE gifts SET cover_fee_amount = 1.06 WHERE id=$1`, [atCharge]);
  await q(`UPDATE gifts SET cover_fee_amount = 1.81 WHERE id=$1`, [beforeFee]);
  await q(`UPDATE fin_transactions SET amount = 50.00 WHERE gift_id=$1 AND type='income'`, [beforeFee]);
  await api("POST", "/finance/transactions", tok, { date: today, description: "Raffle cash box", amount: 40, type: "income", fundId: gen });
  await api("POST", "/finance/transactions", tok, { date: today, description: "Hall hire", amount: 120, type: "expense", fundId: gen });

  const card = (((await api("GET", "/finance/funds-detail", tok)).body || {}).funds || []).find(f => f.id === gen) || {};
  const dlg = (await api("GET", `/finance/funds-detail/rows?fund=${encodeURIComponent(gen)}`, tok)).body || {};
  const list = ((await api("GET", "/finance/transactions?year=all", tok)).body || []);
  const lines = Array.isArray(list) ? list.filter(t => t.fund_id === gen) : [];
  const lineNet = lines.reduce((s, t) => s + (t.type === "income" ? 1 : t.type === "expense" ? -1 : 0) * cents(t.amount), 0);
  const lineIn = lines.filter(t => t.type === "income").reduce((s, t) => s + cents(t.amount), 0);
  const sb = ((((await api("GET", "/finance/summary", tok)).body || {}).fundBalances) || []).find(x => x.id === gen);
  ok("the card, its dialog, Transactions and Finance's fund balances all say $296.06",
    card.balanceCents === 29606 && dlg.balanceCents === 29606 && lineNet === 29606 && !!sb && cents(sb.balance) === 29606,
    [card.balanceCents, dlg.balanceCents, lineNet, sb && sb.balance]);
  ok("\"in\" is one figure on the card, the dialog and the list", card.inCents === dlg.inCents && card.inCents === lineIn, [card.inCents, dlg.inCents, lineIn]);
  ok("the card says covered fees are in ($1.06) and names the $1.81 left out on 1 gift",
    /Card fees donors covered are in: \$1\.06 of/.test(card.balanceWords || "") && /\$1\.81 of card fees donors covered on 1 gift is not in it/.test(card.feeWords || ""), [card.balanceWords, card.feeWords]);
  ok("the card's and the dialog's fee words are the same", String(card.feeWords || "") === String(dlg.feeWords || ""), [card.feeWords, dlg.feeWords]);
});
