# HONEST-7 · Price and the first charge read the same everywhere; every export foots to its screen

**Why.** The fleet (4 to 5 Dec) read three different stories about the first charge. /pricing said "thirty days after
you sign". The Agreement says "unless your order names a different date". The walk org's signed order charged on
Dec 15 for a Dec 5 signing. Billing said "Nothing billed", and a yearly order's term read "Month to month". Every export
held more rows than the screen that offered it (77 against 75 people, 205 against 204 gifts, 137 against Everyone's
135, 291 against 287 posted), and the audit row said 81 for a file of 77.

**What changed.**
1. /pricing, its FAQ, the FAQ page and /why read one file, `client/src/marketing/data/firstCharge.js`, whose rule is the
   Agreement's own sentence. The Terms page's setup-fee paragraph says what the Agreement says.
   `tests/agree1-contract.test.js` §4 checks both, and has been proven able to fail.
2. A yearly order's term is "Twelve months, renews yearly" (`server/onboard/order.js termWordsFor`). Billing has a
   `chargeLine` ("Nothing charged yet. First charge <date>: $X.") from a live order or the trial. It also has a
   `bandLine`, and the next band is said as a rung of the same ladder (`shared/pricing.js ladderWords`). A signed
   order that was later withdrawn says so, never a first charge it will not make.
3. `shared/numbers/exportFooting.js` adds three things. One is the bookkeeper file's footing, which month close and the
   banner both read, through `reportHooks.run`, the download's own handler. Another is the donors export's sentence.
   The third is a quote-aware CSV record count, which the audit row uses when no route count is set. The Your Data
   zip's README states each big file's rows beside its screen, and gifts.csv has a Counts as column.
4. Transactions sort by the signed amount (`ledgerTotals.byAmount`), with ↓ as largest first. Budget actuals read the
   ledger by type. A line on no account of its kind is its own row and is never budgeted.
5. Done on This week's five brings in the next person through the same step as Not now (`bringNext`). The /status
   heading names silent families instead of saying "Working now", and the page shows "Last checked" and refreshes
   every minute.
6. The $25 gifts that "Import undo left" were never an import's. They came from the staging walk's step 4, one a night,
   and were never taken back. The walk now deletes its own gift. `scripts/ops/honest7-walk-gifts.js` lists the
   leftovers (dry run). With --apply it removes them through the app. `tests/real-shaped.test.js` §H7 runs the walk's
   file and clicks and puts a hand gift between the import and its Undo.

**Left for the next brief.** The board pack's budget actual still sums the ledger without reading type
(`server/reports/boardPack.js`).
