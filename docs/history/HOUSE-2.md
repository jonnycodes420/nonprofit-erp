# HOUSE-2 · One definition of a gift, and dead code in the archive

## PR 1 · the moves (branch `split-house2`)
- **`server/money/money.js` is `server/money/cents.js`.** Two files named money.js did different jobs: this one
  parses, stores and prints cents; `shared/numbers/money.js` says which rows count as money. No shim.
- **`server/numbers/numbers.js` is `server/numbers/screenTotals.js`.** It composes figure sources into what a
  screen shows (a donor's First, Largest and Average, a campaign's raised total). It stayed under `server/`
  and kept its ratchet counts: in `shared/numbers/` it would have been exempt from `money-math` with seven
  sums of its own. `numberCheck.js` checks and `cameDue.js` recomputes through the one writer, so both kept their names.
- **`movedModules.json` carries a rename**, so `readSource()` and `route-diff.js` still read both as they were at the root.
- **`archive/`** holds superseded code. `arch-check` and `affected` skip it, `.ignore` keeps it out of ripgrep,
  `.railwayignore` out of the deploy, and `script-guards` fails if live code requires a file in it.
- **The spec/test pairs were not duplicates.** `breaker.test.js`, `perf-app.test.js` and `perf-giving.test.js` were
  one-line wrappers that ran the `.spec.js` beside them; archiving either half would have switched the suite off.
  Each pair is now one `.test.js` holding the old spec, so the battery runs the same checks.
- **The webhook's recognition list was already generated from `EARLIER_PLANS`** (`server/billing/billingPlans.js`,
  PRICING-2), so nothing changed there.

## PR 2 · the checks (branch `house-2`)
- **Five copies of "a gift, not refunded in full" were in the tree** (the donor count, the gift count, an import's kept
  total, the givers source, Insights) and one in a repair script. Same SQL today, five places to drift. The fragments
  are `KEPT` and `NOT_REFUNDED` in `shared/numbers/money.js`, and the rest read them. The queries are the same text.
- **The bare `amount > 0`** is in 119 lines of 72 files. Swapping each for `GIFT` would change what some count (a
  refunded gift, a credit row), so it is a ratchet, not a sweep: each is its own small decision.
- **About fifty places saved a file by hand.** Nine said nothing on a failure, two saved the server's error as the file,
  and thirty-odd said nothing on success. The board deck's own fault was still live in the dashboard PDF button a few
  lines above the fixed one. Fixing each would have left the next one to chance, so `downloadFile` stopped throwing: it
  returns and always says. `saveFile` holds the part with no app imports, for the public pages and the free tools.
- **The walk caught what the lint cannot: a sentence that does not last.** The directory said its result in a toast that
  went after 3.5 seconds, so an officer whose export needs an admin saw nothing. It uses the standard line now, where
  a failure stays until it is closed.
- **The lint looks for saving by hand, not for a missing message**, because there is nothing to miss any more.
- **The brief named `shared/numbers/numberCensus.js`; it is `shared/numberCensus.js`.** It stayed: eight screens import it.
  `FIGURE_MODULES` is its index of modules; no screen imports that, so it is not in the browser's download.
- **The screens Home loads take `downloadFile` from `lib/downloadLater.js`,** which fetches the helper on the press.
  Imported directly it put 1.7 KB into every page's first load, over Home's budget. If the helper can't be fetched the
  press says so in the browser's own box.
- **Found, not fixed here:** on a person's profile the calendar menu beside a next step opens leftward out of the right
  rail and the main column covers it, so its .ics can be reached only by keyboard. It did before this build.
