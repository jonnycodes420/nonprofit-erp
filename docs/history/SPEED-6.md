# SPEED-6 · Each person's giving is added up once, when the gift is written

**Why.** After SPEED-5, the nightly runner was still over budget at 30,000 people and 180,000 gifts: the Donors list, its counts
and Gifts by fund. Sorting by Room to give was refused there ("This took too long"). Each of these added up every person's gifts
again on every look.

**Where the time went** (30,000 people, measured on main before anything was changed; EXPLAIN (ANALYZE, BUFFERS) in the report):

1. **The list** spent 88 of its 137 ms adding up 180,034 gift rows for Lifetime (`LIFETIME_SET`), on every page.
2. **The counts** spent 108 ms adding up the gifts again for each person's last kept gift, then 140 ms on the lapse buckets.
3. **Gifts by fund** read each of its 30,236 gifts' fund lines twice through a LATERAL, plus a donor lookup per gift.
4. **Room to give** compared every person against an array of 30,000 ids, one row at a time (30,000 × 30,000).

**What changed.**
- `donor_gift_summary` (`server/money/giftSummary.js`, DDL `2026-12-20-speed6.js`): one row per person per org, with money, the
  gift count and the last kept gift date, plus the day each will next change by itself (a scheduled gift coming due). Statement
  triggers on `gifts` rewrite it in the same transaction as any write to a gift, so no door can skip it and none was added. A row
  whose day has passed is never read: that person's figure is asked of the gifts until the row is rolled forward.
- An org is read from the summary only once its backfill has run (`gift_summary_pending`); the backfill runs at boot in batches
  of 2,000 people, each a short transaction under `lock_timeout` with a retry.
- The nightly check (`giftSummaryNightly`) recounts every person from the gifts, fixes any row that differs, and logs each fix
  with the person, the column and both values (`gift_summary_fixes`, `/health.giftSummary`). The truth check reads the same recount.
- Gifts by fund: an index alone could not get under 500 ms, and a `fund_month_summary` could not keep its distinct-donor counts
  (people cannot be added across months), so the query itself was rewritten: one LEFT JOIN to fund lines in place of two LATERALs.
  Same rows, 219–294 ms → 99–103 ms.
- Room to give: the ranks are kept per org (`server/wealth/roomCache.js`) with the oldest transaction running when they
  were worked out. On the next look, only the people with a row written since in a table the rank reads are worked out
  again (gifts: the summary row's `touched` stamp; scores, monthly gifts, events, hours, screening: the row's own xmin),
  plus anyone whose last row there is gone. A new day works out the whole org again. The page is sorted by id first and
  the rank is looked up by key in one JSON object (main compared each row with an array of 30,000 ids).

**The rule.** The summary is a cache of the gifts table, written only by the gift writers, and the gifts table always wins
(`docs/decisions/money-and-gifts.md`).

**What was learned.**
- A summary row with nothing left in it is a row left behind: real-shaped's undo-to-baseline check found the zero row of
  a person whose only gifts were undone. A person with no gifts now holds no row, as before their first gift.
- Worked out whole on every look, Room to give at 30,000 blocks the server's one thread for about half a second. That
  slows every request beside it, not only its own: the list and counts went over their budgets until it stopped.
- Scores are rewritten in the background for the people a save touched, so a cache that recounts everything when the
  scores table changes recounts everything after every save.

**What is still over** (this Mac, 30 rounds, load average 4 to 5): Gifts by fund at p95 (its median is about 250 ms,
and a stored answer is 3 ms, but it stalls when the server does), and Room to give's first look after a server starts
(a whole-org count, 1.3 s quiet, 3.8 s under load), which sets its p95.
