# FIX-70 · Statements open, the thank-you queue says the right money, amounts are saved as typed

**Why.** Jarvis's walk of 18 to 19 Dec 2026 (staging 28fa45ca). Year-end statements timed out six times of six while Home said
"862 donors get a 2026 statement. Made." The thank-you headline and its sentence were $40 apart. Drafts thanked for "$0" and
"0 hours", "abc123" saved $123, an unconfirmed $9,999,999 gift reached Highlights, and one giving page showed four different
totals.

1. **Statements.** Two reads grew with the square of the statements. For each paper, the list read the whole paper again for
   every person on file to ask whether anybody was erased; and the year's sum read every run's items again for each paper, with
   no index to find them by. A list now reads `receipts.facts`, kept by a trigger beside the paper; both lookups go by index;
   and the plan no longer depends on the database's row counts, which are old right after a big run. Every lookup on this path finds its
   row by id alone, or reads each table once: "this id, in this org" let the database walk the whole org per row, and the review
   still timed out that way until the probe below. The year's count and runs
   are stored answers. The review carries totals and one page (it was 24 MB for 30,000 donors). `built()` is the one answer to
   "are they made", so Home says Made only when every statement is.
2. **The queue's dollars** are one function. Cause: the headline added up the drafts listed, and a draft left the list when its
   first gift was thanked another way, with the day's other gift still waiting.
3. **Drafts and tasks.** A draft never names a refunded gift or no hours; one milestone letter per person per milestone;
   thanking a gift and its task close each other; a Major Gifts card leads with thanking by This week's five's own rule.
4. **Amounts.** One box and one reader, about 60 fields moved to them, and the same check on the server.
5. **Unconfirmed gifts** go through countsInTotals on every surface, and the guard now sees rankings and averages as well as sums.
   Xero was being sent them too (QuickBooks was not). Home's newest gift counts as of the day that Home is for.
   The staging walk after the merge found two sentences the guard could not see, because neither holds a wrong number: the Gift
   History header called the gift "refunded in full", and the timeline said only "Not thanked yet". Both now say it is not confirmed.
6. **Giving pages.** One computation for goal, raised and givers. A start closes for good when its gift comes in.

**The probe worth keeping.** A read that is fast on a quiet test database can be quadratic the hour after an import, when the
planner thinks the org is nearly empty. To see it: on a throwaway database, turn autovacuum off for the tables, set
`pg_statistic.stadistinct` for their `org_id` to a large number and clear the common values, then open each screen. Three of the
five statement reads that looked finished timed out under it.
