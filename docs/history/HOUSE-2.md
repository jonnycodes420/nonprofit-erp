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
