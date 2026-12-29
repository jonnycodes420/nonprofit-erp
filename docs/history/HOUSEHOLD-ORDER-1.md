# HOUSEHOLD-ORDER-1: a household's people come back in one order

`profile-speed1` §1 went red by chance (seen on PR 1016, run 8 of 8): the one-trip profile and the
route alone listed a household's two people in opposite orders at `.move.household.ids`.

Two reads had no order, so the database chose one each time:

- `server/insights/nextMoveOf.js` took the household's ids as the database returned them. This is the
  read the red named. It now keeps the move's own order and only drops who is gone.
- `server/insights/insightsData.js` `rowsFor` read the organization's people with no order. The first
  person is the one the household's move starts with, so that could change too. It is now the household's main person
  first, then who gave most, then id, which is the household export's rule.

§1a of the suite makes each of the two people the main one in turn, so an order left to the database
is wrong in two of its four cases whichever way it falls.

## Also here: `journeys4-triggers` §6, red about one run in eighteen

The late check of this PR met it (35 people started where 5 were expected). The test names its
organizations with random letters and then finds people by "_q" and "_k" in their ids. When the random
letters began with q or k, the search matched everybody in the organization. The name now starts with
x. With the name forced to start with q the suite fails as CI did; with the fix it passes, also when
q is the next letter.
