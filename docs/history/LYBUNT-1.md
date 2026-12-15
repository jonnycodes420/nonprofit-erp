# LYBUNT-1 · A gift refunded in full is not "gave last year"

Class 1 (one figure, computed once). Jonathan's decision, 15 Dec 2026, on a question LOAD-2 left open.

## Why they differed
`shared/numbers/bunt.js` holds the rule in two forms. The predicate (`buntSql`: Donors, Groups) read `GIFT`, which leaves
out a gift refunded in full. The one-pass form the report and its header use (`lybuntSet`, MOPUP-3) read `amount > 0`, and
its comment said that was "a GIFT exactly". It was until MONEY-4 added refunds in full to `GIFT`. It was wrong both ways:
- last year's only gift refunded in full: on the report, not in the group;
- gave last year, this year's gift refunded in full: in the group, not on the report.

`lybuntSet` now reads `KEPT` beside `MONEY`, which together are `GIFT`. SYBUNT's one-pass form already did.

## Learned
- **Counts can agree while the people don't.** With one person of each kind the report and the group both said 4, with
  a different fourth person. The suite compares ids as well as counts.
- The truth check had the right key all along; no fixture it ran on had a LYBUNT person with a full refund. It now has one
  (`tests/truth2-money-counts.test.js` §3b), and its `bunt` pass also compares the Groups starter cards.
- LYBUNT is a stored report (LOAD-2). A copy stored before the deploy is served until the org's next change or its own
  midnight, whichever is first, so on the day this ships the report can show the old count for a few hours.

## Found, left alone (for the next brief)
Three more places treat a gift refunded in full as given:
1. **Donors' Lapsed total** (`server/donors/peopleCounts.js`, `amount > 0`) counts a person whose only gift was refunded in
   full; the list it labels does not.
2. **Giving rhythm** (`server/effects/afterChange.js` rhythmFor, and engagement's `patternOf`) reads a refunded gift as a
   giving day, so a person can read "On track" beside Lapsed. It is stored, so a fix needs the stored dates worked out again.
3. **SYBUNT's "last year they gave"** (`bunt.js` sybuntSet `last`, `givingBetween.js` LAST_YEAR_JOIN) can name the year of a
   refunded gift. Read in the code, not reproduced.

The truth check's own gift count (`tests/lib/truth4Pairs.js` `counted`) also predates the refund rule; the screens are right.
