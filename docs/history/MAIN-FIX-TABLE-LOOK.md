# MAIN-FIX-TABLE-LOOK · Two tests that went red by chance or without saying why (29 December 2026)

**`plan-changes` §10, "GET and HEAD write nothing in any of 342 tables".** It failed first and passed on its retry. It reads every
table in one long UNION with no order and compares the answers as text; Postgres sometimes returns the parts in another order.
Reproduced: with nothing asked of the server, two of its looks differed in order alone. Now the look is sorted by table, and a
red names the tables that were written.

**`clean1-merge`, "every surface agrees after a merge, a gift deleted, and the undo".** One difference, once, and the log gave only
the count, so its cause is still open. A red now prints the differences. Its reset also left the giving totals behind
(`donor_gift_summary`; the triggers that keep it are off during the reset), which made a retry red for a second reason.

FIX-250's sign-in lines, which this pull request first carried, reached main with FIX-190.
