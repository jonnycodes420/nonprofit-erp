# SCOPE-1 · Every money number says what it counts, and the same number reads the same everywhere

**Why.** The fleet's waves found money figures that were right but unlabelled, so two true numbers read as a contradiction:
Transactions' total beside Posted ($293 apart in org_stagewalk), a fund header with no period, "Deposits not yet matched
$2,515,755.62" beside a Waiting bucket of $100,097.56, "GEN" and "General Operating" as two funds, Home's "100 in your care" beside
Mine 86, Data Health's 97 beside its 261, Billing's 1,539 records beside a Donors tab of 2,508. No figure changed meaning here.

1. **Transactions.** `shared/numbers/txnScope.js` says what a line is (a gift's, other income, money out) and builds the compare
   line. The $293 was $253 of refunds and a $40 bake sale; the $27.50 between a fund balance and Posted is that $40 less $12.50 out.
2. **Funds.** `shared/numbers/fundScope.js` writes each header with its scope and period. The funds read ignored the year toggle
   and was fiscal while its label said the month; it takes `basis` now, and in/out are the year to date.
3. **Fund names.** `displayName` is the one name (Finance, Reports' funds group, Atlas). An imported code is a fund named like a
   code with the import's description; `fundMerge` offers it as a look-alike of the one named fund it abbreviates.
4. **Waiting.** `ledgerStatus.waitingAge` gives the oldest date and the over-30 and over-90 figures; the ledger-status source took
   a `before` date and an oldest-first order. `waitingVsUnmatched` says the two figures are the bank's check and the books' check
   and names the overlap. Neither was wrong.
5. **Home.** Ownership reads `listPins.mineIds`/`mineTotal` (FIX-72's definition) in the five and the portfolio card. Donors
   search drops a trailing "(record 2 of 3)" tag, which is why one of the five could not be found by the name Home printed.
6. **Data Health and Billing** each carry a sentence saying what they count against the neighbouring number.

**Tests.** The truth check gains `tests/lib/scope1Checks.js`: Transactions' gift lines less refunds = Posted = a key by hand;
the funds' Waiting = the bucket; the age figures nest; Home's yours = Mine. `tests/ledger3-funds.test.js` §4 runs it on a fixture
with other income and plants `SCOPE1_PLANT=nongift` (a non-gift line counted as a gift): red, then green.

**Worth keeping.** A new shared/numbers file the client imports must be added to Vite's CommonJS list (`client/vite.config.js`),
or the build fails with "not exported". Two true numbers side by side need the sentence that joins them, or they read as a bug.
