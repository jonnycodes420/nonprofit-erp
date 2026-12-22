# FIX-79 · Major gifts lives in one place

**Why.** Jonathan, prod, 21 Dec 2026: on a customer org, Fundraising had a "Major gifts" tab (At a glance, Proposals) and the
sidebar had Major Gifts (Top 100, Portfolios, Pipeline, Plans). Same name, two screens. Looking for the customer's Top 100 he
landed on Fundraising's tab and thought it was gone. ASKS-1 moved four views to the page and left two behind; NAV-2 then put
the page's views inside Fundraising's tab when Major Gifts was off the rail, after the two that stayed.

1. **One home.** `MajorGiftsPage` is the one Major gifts screen. With Major Gifts on the person's rail, Fundraising has no
   Major gifts tab (`navMoves.js frSectionsShown`, which needs `mgInFundraising`'s list, null on the rail or while unknown).
   Off the rail, Fundraising's Major gifts tab draws `MajorGiftsPage embedded` (no page title of its own, Fundraising keeps the
   address as `?fr=<tab>`), with the page's tabs in the page's order, and no parts strip.
2. **Nothing is lost.** At a glance (`/major-gifts/dashboard`: officer activity, asked vs committed, stage cards) and Proposals
   (`/proposals`) are not Pipeline's data (`/pipeline`), so they are tabs `glance` and `proposals` after Plans
   (`majorGiftsTab.js MG_VIEWS`, `server/org/menu.js MG_VIEW_IDS`), and the "Major Gifts shows" list offers them. A list saved
   before FIX-79 is a plain JSON array and never had the choice; it reads with both added (`savedViewsOf`). Lists saved since
   are `{"v":2,"views":[…]}` and mean exactly what they say. No row is rewritten.
3. **Old addresses.** `?fr=majorgifts` on the rail opens the page on its first tab; `?fr=proposals` opens Proposals
   (`routeMajorGifts`). `?subtab=` on /app/fundraising and `/dashboard?tab=fundraising&subtab=` read as `?fr=` (`parseAppUrl`).
   When the rail is only known after Fundraising opened on such an address, App moves it (the mirror of NAV-2's effect).
   Fundraising waits (skeleton) on a Major gifts address until it knows, so it never draws Overview and rewrites the address.
4. **Top 100 first.** Unchanged rule, now true wherever the page is drawn: `mgViewIn(mgView(…))` in both places.

**Cross-product.** `fundraisingSections.js` (Core) may not import `majorGiftsTab.js` (Programs), so the section's own `parts` is
one entry naming where it opens; the real parts always come from the org's views through `frShown`.

**Test.** `tests/nav1-menu.test.js` §10 (and the browser leg: on the rail, Fundraising has no Major gifts tab and the three old
addresses land on the page; off the rail, Fundraising → Major gifts is the page with six tabs, Top 100 first). Red on main
bff8e940d: 10 failures (browser leg skipped there); green on the branch, 105 passed. asks1 §2 and the first-frame leg's
address pattern follow the new home.
