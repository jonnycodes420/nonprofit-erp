# FIX-92 · One sign-in for the fleet, and a connection says what the money is really doing (2026-12-27)

**Why.** The fleet's night of 25 to 26 Dec (on 795ec290) could not look at Harborlight, and found Stripe's card saying
"nothing moving now" with $113.80 on its way.

1. **One sign-in.** `org_memberships` and the switcher already existed (ACCESS-1). The staging seed gives the walker a
   viewer's seat in Harborlight; `shared/viewOnly.js` refuses its writes by method. No new kind of account.
2. **Connections.** The card read only gifts on file. The hourly Stripe check now keeps a few facts about payouts and charges
   (`orgs.stripe_money`, `server/connections/stripeMoney.js`), so a card never waits on Stripe. Health read 0 beside
   Finance's 1 because it looks back 72 hours; it keeps that window, names it, and counts the open ones apart.
   QuickBooks' 13 gifts were from before the day sending starts, so the Pending rule never saw them.
3. **A gift on its way** is a hold of its own in `mayAsk.js` (`coming`), between "thank first" and "wait". Three places
   suggested an ask without reading that rule: the Giving tab's Suggested Asks, a journey's suggestion and a move for
   somebody going quiet.
4. **Thank-yous.** The header's counts were set by whichever read finished last, so an older one could move it after the list.
5. **Retention.** A blank percent was handed to Atlas as 0, and Ask why worked out its own calendar-year rate.
6. **Small words.** Imports stored a memorial as `memorial` while every reader asked for `memory`, so the row said nothing and
   a letter would have said "in honor of". `tributeKind` reads both, so older imports are right too.

**Chosen.** A proposal's own ask waits too while a gift is on its way (the stricter reading). A start day somebody chose, with
sends since it, is a decision, and gifts before it are not counted against it. Stripe's card says "a payout is on its way"
without the amount, which Finance holds and opens. `/status` still speaks for the check's 72 hours.

**Not reproduced.** Two gifts dated on two days before Steward: each letter named its own row's gifts, on main as well.

**The slow list CI found.** The Donors list read 10,000 people in 4.7 s, four times running, then passed on the retry. `LIFETIME_SET` (SPEED-6) is
fenced so Postgres joins it whole, but the fence hides nothing about how many rows it guesses. Just after a large import `donor_gift_summary`'s
statistics are behind, the guess is 1, and a nested loop over all 10,000 rows per person was priced at 159,534 against 159,425 for the hashed join.
Postgres treats costs within 1% as equal. A line that adds no row now keeps the guess at 1,000 or more, and the nested loop is priced at 1,927,072.
