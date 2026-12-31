# LOGO-2 · Steward's name is set in Fraunces italic beside the same house, and the house sits on deep forest (2026-12-31)

**Why.** Jonathan picked logo 52F in place of the cursive name (LOGO-1), then deep forest `#143A2A` in place of emerald behind the
house. The house itself has not changed. The name is drawn from Fraunces Medium Italic (an open font) and saved as shapes, so no font loads.

**What changed.** The files in `client/public/brand/` and `assets/brand/`, so every page, Steward's own email and every PDF follow;
the favicon, phone icon and app icon; the link preview and the LinkedIn cover, which also say stewardgives.com now.

**Decided while building.**
- **The name is wider for its height** (5.28 to 1, before 3.98 to 1), so each height is four fifths of what it was. The logo takes
  about 6% more width than before and nothing beside it moves.
- **The PNGs keep their 600 by 160 canvas.** An email already in an inbox asks for the same address at that shape, so a new shape
  would have stretched the logo in old mail. No server code changed.
- **`?v=52f` and `?v=forest`,** because `/brand/` may be kept for a day and a tab icon for longer. The service worker's cache has a new name.
- **Only the tile behind the house is deep forest.** Emerald everywhere else in the app stays as it is.
- **Left alone:** the organization's own logo wherever it shows, and the stewardapp.dev addresses DOMAIN-1's second part moves.

**The guard.** Two checks in `tests/brand-allowlist.test.js`: every box the logo is drawn in has the file's own shape, and the tab
icon is deep forest. The first is red with the new files at the old shape in the code; the second is red on the code before this.

**Two tests that fail only on December 31 are corrected here,** because they stopped this change's own run that day. Neither
is about the logo, both came in after NEWYEAR-1 looked for this, and Steward was right in both.

- `atlas17-boundaries` §5 waited for "in 2026 so far". Steward says "so far" while the year has days left, so on its last
  day it says "in 2026". The test now goes by the same rule.
- `flows11Checks` (`giftDialog`, seen in `real-shaped` §F112 FIX-212) stopped reading when the last year held no gifts, before it
  added the rows listed as not counted. On December 31 a refund dated a year ago to the day is inside the dates and its
  gift, a day older, is not, so the refund is the only row. It is added first now. A figure with no rows behind it still fails.
