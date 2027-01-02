# After FIX-99 part 1: two small faults its review found on main

**Kept pages of somebody who works in two organizations.** Steward keeps Home, Drift, the stewardship numbers and the setup
page per person and works them out again after a change. It did that signed in to the first organization the person joined, so
what was kept for them in another one was never brought up to date, an extra copy was kept in the first, and the nightly
comparison logged a difference that wasn't one. Nothing of one organization was kept or shown in the other.
`signInternalToken` now takes the organization, and `computeFresh` names the one the answer is kept for. `requireAuth` still
reads the person's place on that team live and refuses one that has ended. The morning email names none on purpose: it is made
only for a person's first organization (FIX-172). Checks: `tests/scale2-same-numbers.test.js` §4, three red before.

**A person's columns on the Donors list, in no fixed order.** `cellsFor` wrote each cell when its read finished, so the same
answer could come back with its columns in another order, and `access2-portfolio`, which compares two answers whole, went red by
chance. They now come in the order asked for. Check: `tests/list1-columns-filters.test.js` §3, red before.
