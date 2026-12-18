# ATLAS-27 · Atlas does the arithmetic and explains its basis

Fleet, 17 to 18 Dec. Class 1 (divergence): each wrong answer was a sum done somewhere other than the one place sums are
done, or a total that never said what it held.

- **A model does not do sums.** "Annual Fund 2026 has raised $250 of its $20,000 goal" got an answer worked out in the
  model's head. Arithmetic is now `shared/numbers/compute.js`, integer cents, one decimal for a share (half up, in
  integers), and every result carries its working. Amounts she typed never reach the model: `typedSums.js` reads them in
  code, ahead of the agent (`firstReaders.js`, one line in `routes/atlas.js`). The agent's `compute` tool accepts only a
  figure ref from this turn or an amount written in her question, so `ground.js` still sees every number come from a read.
- **A typed amount is matched to the screens.** "Fundraising shows $2,659,246.62" is checked against the figures a screen
  shows today (all gifts, this and last fiscal year, the calendar year, the erased line). A match opens its rows; no match
  is said ("used it as you typed it").
- **Strict versus inclusive is one rule** (`shared/numbers/threshold.js`). `find.js` used to drop the op on `gave_total`, so
  "at least $1,000" quietly became "more than". The Donors list's `gaveOver` is strict, so at least asks for one cent less.
- **A list over a period shows the period's amount.** Fenwick read $146,425 lifetime in a list of who gave this fiscal year;
  `reply.js` now shows "Gave this fiscal year (…)" at $26,175, and opens the gifts in those days.
- **Every total says what it includes** (`includes.js`), read by `allGifts.erasedIn` over the total's days. Jarvis's
  "$233 erased line" question gets the count, the total, Finance's All gifts with it and the Donors tab without it, and why.
- **Briefings always carry the open ask (or that there is none), the unthanked count, and thank first** (`briefOpen.js`,
  reading `mayAsk.holdsFor`). HOLD_WORDS begins "No ask yet:", which `briefWhole` drops as a fragment, so the line is
  reworded as whole sentences.
- **No budget is one line.** `budgetAsk.js` says there is none, where one is set, and spending by fund from
  `fundCard.fundLedger` (the fund card's own read), added up by the calculator.
- **The walk fixture started with Steward in 2016**, as staging's org did, so its gifts wait for thanks (Fenwick's 98).

Not on main when this was built: FIX-66's "counts in totals" rule. This build reads the pieces already there
(`allGifts.ERASED`, `mayAsk`). Found, for a later brief: `gave_total` is applied per record before one person's records are
folded, so a person filed four times at $1,030 each is not "over $2,000".

Guard: `tests/atlas27-arithmetic.test.js`, with the whole eval (82 cases) against the stand-in as its §0. Planted: a
difference returning `a − b` unsigned, a dead typed-sums reader, and "gap" dropped from the difference words each turned it red.
