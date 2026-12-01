# NUMBERS-13 · For the fleet

**Surfaces changed:** Finance → Transactions (each row's amount, the totals row and its sentence); Finance → Overview →
Monthly Breakdown (a line saying what its net counts); Finance → This month → Money in, by month (a line saying it is
gifts only); Recurring giving (the headline sentence, the status filter's new **Waiting on a gift**, Past due now
including an offline plan 7+ days late, a line defining both); Reports → Monthly givers and status (running plans only,
card and offline, "A month" column); Reports → Your dashboard → Recurring health tile; Reports → Dashboards → Recurring
(the answer sentence, its count, Monthly giving, "by where they stand" with an Offline row); Groups → Monthly givers
starter; Ask's "Monthly giving"; Home → Today card (your tasks due today and overdue); Home → Thread → **See all N in
the Thread** (opens the full Thread list in place) and its band headers; Home → This week's five (Done, Not now and
Doesn't fit show the Undo toast; Done this week has **Reopen**); the moves browser (`/dashboard?moves=all`, a new
"Marked done or set aside this week" list with **Reopen**); a person's timeline after Delete gift (one "Gift deleted:"
line) and the Delete gift dialog's words; the addresses `/app/connections`, `/app/data-health`, `/app/datahealth` (and
any `/app/<word>` that names no screen, which now opens Home).

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** Finance → Transactions, this year. Find a refund row: it reads "−$15" with "refund"
   under it, never "+-$15". Add up every "+" row by hand: it equals the totals row's "+" line. The sentence beside the
   totals says "…in, $X refunded, $Y out." Switch the year to last year and back, and type a search: the totals follow
   the rows each time. Off the path: Log a $12.50 expense: the "−" line moves by $12.50 and the "+" line does not.
2. Finance → Overview → Monthly Breakdown, November, beside This month → Money in, by month: the two can differ, and each
   says why (Breakdown: every ledger line less money out; the bar: gifts only).
3. Recurring giving: note "N plans running, $X a month…". Open Reports → Monthly givers and status: N rows, footer "A
   month" = $X. Reports → Your dashboard → Recurring health: N and $X, and it says paused plans are not counted. Reports
   → Dashboards → Recurring: "N recurring plans running bring in $X a month." Click the count: N rows.
4. **(Needs a write.)** Recurring giving: an offline plan whose date is 1 to 7 days past reads **Waiting on a gift**, and
   hovering it says why it is not yet Past due. Pick the filter **Past due**: an offline plan 8+ days late is listed. Off
   the path: record the late gift on that person; the plan leaves Past due.
5. Groups → Monthly givers: the walk org's sustainer (the one with the $20 offline plan) is in it.
6. Home → Today: "N tasks due today · M overdue" equals Tasks' Today and Overdue. Click "M overdue": Tasks opens on
   Overdue. Off the path: with no tasks today or late and no meetings, it says "Nothing due today."
7. Home → Thread → **See all N in the Thread**: the whole list opens on Home, its first person first; each band header's
   number equals the rows under it, and Overdue's equals the overdue count Home's sentence gives.
8. **(Needs a write.)** Home → This week's five → Open a person → **Done**: an Undo toast appears; press Undo: they are
   back. Then **Not now**: Undo brings them back and the person who came in goes back out. Second click off the path:
   Done, let the toast go, then `/dashboard?moves=all` → "Marked done or set aside this week" → **Reopen**: back in the
   five. A second Reopen on the same row says it is already open.
9. **(Needs a write.)** A person's profile → Giving → delete a gift that had no thank-you: the timeline gains one line
   "Gift deleted: $… of …". Recent changes → Undo: the gift is back and the line is gone.
10. Type `/app/connections`, `/app/data-health`, `/app/datahealth` and `/app/anything-else` in the address bar: Settings →
    Connections, Donors → Data health, Data health, and Home. Never a blank page. Run it as the officer too.

**What could have broken nearby:** Ask's "Monthly giving" (now the running plans, offline included); the Board dashboard's
"Monthly givers" (now running plans); the Donors filter "Gives monthly" and journey triggers on Monthly givers (an
offline monthly plan now counts); the Thread's order (a person carrying a late step now sits in Overdue); Home's rail
list for "People with a next step"; the Recurring At-risk queue (cards only; an offline plan 7+ days late is not a card
to fix); saved reports built on "Monthly and recurring gifts" (offline plans are now rows too; a filter on Status still
reads the plan's own word); a gift delete's NUMBERS-10 "Thank-you cancelled:" line (unchanged when a thank-you was
cancelled).
