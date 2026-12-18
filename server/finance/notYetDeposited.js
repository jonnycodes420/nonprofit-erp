// server/finance/notYetDeposited.js · ATLAS-14. FINANCE'S "NOT YET ON A DEPOSIT", ONCE.
//
// The gifts that came in as money somebody banks (a check, cash, a bank
// transfer), in the last ninety days, that are on no deposit. Finance's "Not yet
// on a deposit" line, FIX-59's "They were already deposited", the deposit Atlas
// matches and the route that records it all read this one SQL, so the set Atlas
// searches is the set the screen counts. The rules inside it are NUMBERS-3's
// (shared/numbers/deposited.js, money.js); this file only puts them together.
"use strict";
const NUM = require("../../shared/numbers");
const orgTime = require("../../shared/numbers/orgTime");
const TODAY = orgIdSql => orgTime.orgTodaySql(orgTime.orgTzSql(orgIdSql));

// FIX-66: a gift of an erased person is in no total (countsInTotals.js), this line's included: it is on Finance's erased line.
const SQL = (g = "g") => `${NUM.deposited.BANKED(g)} AND ${NUM.money.MONEY(g)}
          AND ${g}.date >= (${TODAY(`${g}.org_id`)} - ${NUM.deposited.UNDEPOSITED_DAYS})::text AND ${NUM.deposited.NOT_DEPOSITED(g)}
          AND ${require("../../shared/numbers/countsInTotals").GIFT_PERSON_NOT_ERASED(g)}`;

module.exports = { SQL };
