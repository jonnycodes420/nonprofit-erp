# LEDGER-1 · Every figure is computed once, and no screen does its own math

Class 1 of the seven (29 Nov): "Same number, computed five ways." NUMBERS-4/5 put every money SUM on
the rule; counts and grouped figures were still worked out per screen, and nothing stopped a new
screen from writing its own.

- **The ratchet.** `money-math` and `gift-counts` in `scripts/ci/arch-check.js`, baselined on main
  (383 and 108 lines) and lowered by the sites this build moved. "The ledger layer" in
  ARCHITECTURE.md says what is exempt.
- **The pipeline.** Home's card counted assigned people by their placed stage, five stages; the board
  counted the signed-in fundraiser's people by placed-or-suggested stage and added Lapsed. Both read
  `shared/numbers/pipeline.js` now, with one sentence: Lapsed is not a stage. The board card's figure
  says "Lifetime", the profile's word; the Hyacinth reading was another person's card (on staging her
  card and profile both read $1,320, no ask; the $19.9k/$10k card is a different steward-stage person).
- **Drift.** The heading counted people reached in the last 30 days whom the list leaves out. The
  heading is the rows now (`driftFigures.js`), and the reached people are a line of their own.
- **Year-end.** The card's goal line names the goal's own raised figure, so it is never read as a
  percent of the since-Nov-1 total.
- **Words that name a gift.** A thank-you draft's gift clause is restated from the gift rows at every
  read (`giftText.js`). Main already rewrote a draft when the gift was edited through the form; the
  staging rows that still carried an old figure came another way (1 in Harborlight, 3 in the walk
  org on 29 Nov), and the dry run `scripts/ops/ledger1-stale-gift-text.js` lists them. This week's
  five read today's deck's words for a move still in it.
- **Paged lists.** The figure sources end every paged order on the row's id and amount (the whole row as text was tried first and made big orgs' drawers slow enough for the truth check to read "busy"); a paged report's foot
  says "This page only".
