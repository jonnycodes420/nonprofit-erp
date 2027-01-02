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

**A test that was red just after midnight.** `gifts1-money` §6 P (19 checks, both tries on GitHub, Jan 2) dated its meeting ten
minutes ago, which from midnight to 12:10 AM New York is yesterday, before the gift it answers. Steward was right to leave that
gift's thank-you alone. The meeting is never dated before today began now. With the clock at 12:00 AM: 19 red before, none after.

`deploy1-ready` section 7 was red by chance. Every server gives a dead worker's job back once a
minute, and one that looked between the test's plant and its dry run left nothing to list. The
test now holds its own row until the dry run has been read. Made to happen with a second looker
every 40 ms: 2 red before, 0 after.

Staging's first night (Jan 2, 2027): the watcher spoke at one place only, staging's own signup walk. It is
signed in to its own organization while it finishes the signup of the one it just made. No rows reached
anybody they shouldn't, and the route answers 404 anywhere but staging. `walkOrder.js` now does that step for the
organization it made, and `tests/fix99-walls.test.js` section 4 walks it: 4 false alarms before, none after.
