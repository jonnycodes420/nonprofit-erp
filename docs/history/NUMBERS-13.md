## NUMBERS-13 · Every headline foots to the rows it opens, and every committal click can be taken back (2026-12-01)

The fleet's night of 30 Nov read four headlines computed differently from the rows under them, and two of Harborlight's
five lost to a Done with no Undo. Each item was reproduced on staging as the walker before it was fixed.

- **Transactions totals.** Not a snapshot: the total was live (it moved +$50 between readings). Refunds are negative
  income rows; the total took them off while each row drew "+-$15". `shared/numbers/ledgerTotals.js` is now the rule for
  a row and the totals row (in, refunded, out). The Overview's Breakdown and the by-month bar count different rows (every
  ledger line vs gifts only); the $27.50 was a hand-logged $40 less a $12.50 expense. Each now says what it counts.
- **Recurring.** Five surfaces, five rules. `shared/numbers/recurringPlans.js` (PLANS, recurringHeadline): a plan runs
  when its card is charging or past due, or it is an active offline plan; a month is its monthly equivalent. The page,
  the report (its entity reads PLANS), the tile, the Recurring dashboard and its figure sources (so Ask too) and Groups'
  Monthly givers read it. An offline plan inside the 7-day grace is "Waiting on a gift" with why; after it, Past due.
- **Home.** The Today card read calendar meetings only; it now shows the Tasks counts the sidebar reads. "See all" opens
  the Thread's full list in place. A person whose row leads with a step ahead but who carries a late one is Overdue
  (`threadRank.bandFor`), the rule the Thread's own overdue count used, so the header is that total.
- **Undo on the five.** `server/insights/reopenMoves.js`: Reopen for the five and for deck moves, the moves browser's
  "Marked done or set aside this week". Two additive columns record what a click wrote (`outcome_id`, `replaced_by`);
  rows from before the build are found by the click's moment.
- **Gift delete.** Every delete leaves one timeline line, as pledges do. This reverses THANKS-1's "nothing on the
  timeline" (the brief's call); the NUMBERS-10 "Thank-you cancelled" line is unchanged when a thank-you was cancelled.
- **Direct addresses.** `tabRegistry` ADDRESS_ALIASES and APP_ADDRESSES; an unknown `/app/<word>` opens Home; smoke-walk
  loads every address directly.
