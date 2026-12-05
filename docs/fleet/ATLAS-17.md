# ATLAS-17 · For the fleet

**Surfaces changed:** the Atlas panel's answers to: a question naming another organization; "Who is our biggest
donor?" (lifetime and by period); "How many thank-you drafts are ready?"; "How much recurring revenue do we have each
month?"; a person's fiscal-year total when a refund falls in it; follow-ups "How many gifts was that?" and "List them"
after one person's total; briefings ("Give me a briefing", "Monday morning briefing", "How are we doing?") and
questions in two parts; "What changed this week?". Ask (the /ask box) finding an organization by its short name.

**Clicks to try for the next three nights** (walker in org_stagewalk unless marked; officer checks need the officer
sign-in):
1. **(Read only.)** Open Atlas, ask "How much did Harborlight raise this year?". Right: the line starts "I can only
   answer for <your org>", gives your org's fiscal-year figure and says it is yours, not Harborlight's; the mark is
   "–", never the green check. Also "How many donors does Harborlight Youth Collective have?": refused, no number.
   As the officer: the same.
2. **(Read only.)** "Who is our biggest donor?": Fenwick Holdings, Inc., with the same Lifetime as the Donors page
   sorted by Lifetime (first row), then the next two. "Who is our biggest donor this fiscal year?": Reports > Top
   donors' first row for July to June, with the dates said. As the officer: the same names.
3. **(Read only.)** "How many thank-you drafts are ready?": the number of drafts Acknowledgments lists (170 on the
   4 Dec shape), then the gifts in them (214) said apart. "How much recurring revenue do we have each month?": the
   Recurring page's MRR, never "$0 in 0 gifts".
4. **(Read only.)** "How much has Fenwick Holdings given in total?" in Atlas three times and once in the /ask box:
   the same record every time. Then "How many gifts was that?": Fenwick's own gift count. Then "List them": Fenwick's
   gifts, newest first.
5. **(Read only.)** "How much has Cornelius Ambersmith given this fiscal year?": the total never passes the lifetime,
   and the gifts listed add up to the total (a refund reads "less a $15 refund on …").
6. **(Read only.)** "Give me a Monday morning briefing: donors, money this month, overdue tasks, thank-yous waiting."
   Right: an opening line, one line each for Donors, Money this month, Overdue tasks, Thank-yous waiting (each the
   number its screen shows), then "Who to call first" with three names matching "Who should I call first today?".
   "How are we doing?": also Money this fiscal year, Recurring, Lapsed (LYBUNT) and Goal. "How many tasks are overdue,
   and how many thank-yous are waiting?": both answered.
7. **(Needs a write: org_stagewalk.)** Record a $25 gift dated today, then ask "What changed this week?": the gift
   count rises by one and the dollars by $25; click the gifts figure and the new gift is in its rows. Then **off the
   path**: refund it ($25) and ask again: the dollars drop back by $25.
8. **Off the path.** "Brief me on Fenwick Holdings": still Fenwick's own brief, not the org briefing. "How much did
   we raise this fiscal year?": still the plain total (naming your own org is never "another organization").

**What could have broken nearby:** Atlas's period totals ("How much did we raise in November?"), a person's
fiscal-year line (`grounded.js`), Acknowledgments' waiting line (the backlog now also returns the drafts count),
the Ask box's person lookup (`routes/why.js`), Ask's query plan filter on kind (person or organization).
