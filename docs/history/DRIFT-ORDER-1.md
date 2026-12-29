# DRIFT-ORDER-1: Drift names people in one order

`scale2-same-numbers` §3 went red by chance on `/drift` (PR 957, then 1044). No number was wrong and no old
answer was served. The only part that differed was `sinceYesterday`, the people who crossed into or out of
Drift since yesterday, listed in whatever order Postgres returned them.

Postgres changes that order when it gathers statistics on `donors`, which its own housekeeping does at any
moment: before, it reads through an index, after, by where the rows lie. Running `ANALYZE donors` between
the suite's two reads reproduced the red exactly. It showed on the third gift because only then are there
three names to put in another order.

People could see it: Home names the first two of these and counts the rest, so two visits on one morning
could name different people. Rows with equal usual gifts on the Drift list could swap the same way, and at
the list's cap that decided who was on it.

Now they are ordered by the largest usual gift, then name, then id. The suite makes each of three people the
largest giver in turn, so an order left to Postgres is wrong at least twice. Without the fix: 3 of 3 runs red.
