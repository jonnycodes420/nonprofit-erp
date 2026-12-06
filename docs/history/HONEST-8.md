# HONEST-8 · /status checks run and are stored, Billing reads one band, and every banner agrees with the rows under it

**Why.** The fleet (5 to 6 Dec) read six screens whose summary said something the rows under it did not.
- /status said the syncs were "Silent for 7 days" (staging, since Nov 28) and "no checks stored Sep 8 to Nov 10".
- The walk's withdrawn order was $3,990 a year, while Billing put the org in the $249 band.
- The Recurring banner said "Nothing needs you" over a past-due plan.
- Finance's Unrestricted balance held gifts dated after today, which Posted leaves out.
- A deleted donor's recurring plan vanished from Recurring history.
- This week's five showed four names under "1 of 5 done".
- A future event read "2 came of 3 registered", and an archived one counted in Came of registered.
- An auction with three bids said "Closed with no bids" on every item.

**What stopped /status (read on staging by SELECT, and on prod's public /status only).** The scheduler never stopped.
Checks were stored every minute throughout, by both the web process and the worker. From Nov 28 16:11 UTC on staging
(Nov 29 on prod) the two sync lines were stored as "unknown". At first that was because no real org held a live
connection to measure. From Dec 2 it was HONEST-4's rule: 14 days with no real gift meant "nothing to call working".
SAFE-3 reads 24 hours of "unknown" as silent. The "gap" was the time before the first stored check on that database
(Nov 11 on staging, Oct 1 on prod). Prod shows no "Last checked" because its frontend was still on 04716c0 while its
backend was on 8785f1e.

**What changed.**
1. `server/connections/proof.js publicLine`: a check that ran and passed with nothing real in 14 days is stored "up", and its
   sentence says so. A failing check is stored as the failure even when no connection is held. `applyPublicLines` moved
   out of `server/boot/helpers-2.js`. A check that cannot read its gift records is stored as "degraded", and a failed
   insert is logged.
   `server/admin/statusHeading.js` adds the heartbeat: with no check stored in two hours, the heading says "Checks haven't run since
   <time> ET." `scripts/ci/status.js` fails on the same rule. Days before the first stored check are "before checks
   began", not a gap. `scripts/ops/honest8-repair.js` relabels the rows already stored the old way (dry run by default).
2. The order's band in words (`shared/pricing.js bandWords`) sits beside the org's current band on Billing
   (`/billing/agreement` orderBand, currentBand). `walkDeal.make` takes a band, and the walk's step 9b passes the org's own.
3. `/recurring/exceptions` counts offline plans past due by the roster's own rule (`offlineRoster.offlinePastDue`).
4. `shared/numbers/money.js LEDGER_LIVE` now holds `LEDGER_DUE`, so every ledger figure (restricted, unrestricted, the
   monthly breakdown) leaves out a gift dated after today, as Posted does. The data export keeps those rows
   (`LEDGER_NOT_TRASHED`).
5. The recurring roster keeps a cancelled plan whose person is in the Trash, with a note. Restore says "with N recurring
   plans". Plans were never touched by delete, so restore needs no plan work.
6. Week five counts "N to reach · M done this week". A Done found at read (a call or gift logged elsewhere) leaves a
   top-up that the page's own POST on open fills, once. `eventFigures` counts "came" only once the day has come, and the
   year's attendance reads only unarchived events whose day has come. An auction item's closed sentence reads its bids
   (`auctionCore.closedWords`).
