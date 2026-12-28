# MAIN-FIX-BELL-PRESS · every line in the bell answers a press (28 December 2026)

CI's smoke walk ("every control answers a click") went red now and then on a gift's line in the bell (PRs 987 and 988).

**Cause.** A gift's line opens the gift by loading its address (`followLink`, `client/src/lib/atlas.js`) and answers null, and
the bell closed only when it answered a tab. Pressed on that gift's own page, the address was already there, so nothing
happened at all. The walk gets there because pressing a bell line leaves it on the person's page, and the bell's label
changes once its number clears, so it is pressed again as a new control. Reproduced with the walk's own code on the demo
data: dead 2 of 2 on main, 0 of 2 fixed. On a slow connection the bell also stayed open, unchanged, until the page came.
The walk doesn't count that as dead (the page asked for is an answer), but to a person the press looks lost.

**Fix.** `BellPanel.jsx` closes the bell first, then follows the line. The walk's rule is unchanged.

**Guard.** `tests/fix71.test.js` §4 presses the line with the next page held back, then again on the gift's page.
