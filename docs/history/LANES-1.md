## LANES-1 · A product's own change runs its own tests (2026-12-16)

Every PR ran the whole battery: 380 suites, 20 to 50 minutes a shard, for a word on the Grants screen as for a change to how
a gift is written. PRODUCTS-1 had just said which product every module belongs to. This build says it for the tests too and
lets a change inside Programs, Outreach or Atlas run that product's tests and Core's contract.

**The first trap was trust.** Main skips its battery when the same tree already passed, and it read "some shard passed" as
"the battery passed". A product run's shards pass too, so without a change main would have trusted a 15-minute run as a full
one and deployed staging from it. The plan job now carries its lane in its name and the tree check reads it back. A product
push is classed as full, so only a whole battery is ever trusted for it.

**The second was the map.** `products.json` is under `docs/`, so editing it was a docs change. It now picks which tests run:
moving a Core file into Programs would have been a docs-only way around the gate. A lane accepts a change to it only when
every entry that moved belongs to that one product.

**A product's own suites are thin.** Programs has nine, about a minute. Most tests that cover volunteers also open an Atlas
or Core screen, so they are `all`. A lane that ran only the required list would have been quick and nearly blind, so it also
runs the suites the diff reaches and the light `all` suites that touch the product, up to its time.

**The replay says it will be rare for now.** None of the last 400 merged PRs would have taken a product lane. 18 kept their
code inside one lane product, and most of those also changed a suite that is `all`. The brief's rule is "any doubt is full",
so it stayed.

**`core-contract`** is the one new suite: `recordGift` writes and foots, the after-change step runs, a person is one row with
one timeline, `assertSurfacesAgree`, and org scoping on a sample of each product's routes. Planting a missing `org_id` in
`GET /events/:id` first looked like the guard was blind; the plant had landed on another route's identical line.

**The shorter walk found a dead button the battery had missed.** Smoke-walk's every-control pass stops at 40 clicks a screen,
and Tasks' bulk bar sat past the cap. With nothing ticked, Move, Mark done, Delete and Reassign looked live and did nothing.
Walking Outreach alone reached them. They are off now until a task is ticked, and say why.

**The first timed run missed the target.** A one-line Volunteers change (#792) was green in 16 minutes 37 seconds: `fleet` hit its
quarantined flake and ran twice on one shard (725 seconds), while the other five finished inside nine minutes. A related suite
over 150 seconds is now left to main, unless the change is to a fleet check.

**The second timed run depends on what you count.** #797, another one-line Volunteers change: every shard ran in under nine minutes
(longest 8 minutes 35), but it took 24 minutes 7 seconds from opening to green, because other builds held the runners and its
jobs waited. The lane sets how long the tests run. It cannot set how long they queue.

**`core-contract` itself went red on main once, on its first run.** It logged a conversation, which rescores the person a moment
later, and read the surfaces without waiting: the Directory answered from the old score and the profile from the new one. It
waits for the scores now (`drainQueue({ scores: true })`), proven by forcing the scores to land between the two reads.

**With runners free, it is 10 minutes 15 seconds.** #801, one line of Volunteers copy opened when CI was nearly idle: 10 minutes
15 from opening to green, longest shard 9 minutes. It was meant to be closed unmerged, but the repo turns auto-merge on for every
new PR, so it merged; its wording was put back in the next one. Open a PR you do not want merged as a draft.
