# SPEED-5 · Saving a gift and opening the donor list each take under a second

**Why.** The walk org has 2,500 people and 10,000 gifts. Saving a gift there took 1.7 to 2.5 s, and the nightly load run went red
on 18, 19 and 20 Dec on the gift save, the Donors list, its counts and Gifts by fund. It was green on 17 Dec, so something had
just made them slower.

**Where the time went** (30,000 people, 180,000 gifts, measured before anything was changed):

1. **The gift save spent 243 of its 271 ms deciding whether to ask "far larger than usual?"** FIX-63 (17 Dec) made that question
   read three years of the org's gifts, on every save. But it is never asked under $25,000 unless the org set its own amount, or
   has fewer than ten gifts to judge by. So a smaller gift is now answered by finding ten such gifts and stopping. A large gift,
   or a young org, reads the whole pattern as before. The answer is the same; nothing moved to the queue, because the rest of
   what a save does after the gift was already there (LIVE-1, JOBS-1).
2. **The index that answers money sums stopped answering them.** FIX-66 (18 Dec) made every total ask whether a gift is confirmed.
   Those two columns weren't in `gifts_person_money`, so every org-wide sum went back to the gift rows. `gifts_person_counts`
   holds them; the old one is dropped once the new one is valid.
3. **And an index answers alone only where the table has been vacuumed.** Postgres waits for a fifth of a table to be new. `gifts`
   is now vacuumed at 2% new or 5% changed.
4. **The Donors counts were stored, and thrown away by any write at all.** They now name the tables they read, as the stored
   reports do, so a logged call leaves them alone. Gifts by fund, campaign and giving page is stored the same way. Both are
   `stale: false`: the first read after a gift is worked out, never served old.
5. Gifts by fund's rows and its two figures read side by side, and the unfiltered list asks for its count once, not twice.
6. **Those two stores keep to the later refresh.** The at-once refresh after a gift (SPEED-4) recomputed them beside the very
   read that was already working them out: the counts went from 291 to 368 ms at 30,000 under the budget leg. An answer that
   is never served stale is left to the read, and refreshed a moment later for the visits after (`orgSummary.js` READ_ON_ASK).

**What was looked at and left.** The list's own count takes 11 ms at 30,000, so it isn't stored: after a save it would be worked
out again anyway. Sorting the list by Room to give takes over 10 s at 30,000 and is refused; it did before this build too.

**What is still over.** On the nightly runner at 30,000 people, the list, the counts and Gifts by fund are still over their
budgets; the save is far inside them, and at 2,500 all four are. What is left is the whole-org pass itself: Lifetime order and
"last gift" each read every one of the org's gifts per ask, and the runner is about 3.5 times slower than a laptop. The next step
is a per-person gift summary kept at write time, with the day turning handled (a scheduled gift starts to count on its day).
That is a new stored rule over money, so it is its own brief.

**Worth keeping.** Both causes were a rule gaining something it reads, in a build whose own org was small. A rule that every total
reads has an index behind it, and the two are now held together by a check (`tests/list5-fast-list.test.js` §0).
