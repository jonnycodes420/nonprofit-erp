# For the fleet · ACCESS-4 (29 Nov 2026)

Who sees billing, Major Gifts and Giving strength now follows Settings → Team, on the server.

## Surfaces changed
- Settings → Billing (admins only now)
- Settings → Team, the "What each role can do" table (Staff's View cell)
- Home, the Major gifts card ("Open the pipeline")
- Fundraising → Major gifts (At a glance, Proposals)
- Major Gifts page (pipeline board, portfolios, Top 100)
- Donors list: the Giving strength column, the "Sort: giving strength" option, Re-engage's Giving strength column
- A person's profile: the scores card (Engagement, Giving strength, "See why")
- Atlas: questions about the pipeline, open asks, Giving strength or billing
- Settings → Billing's plan card line "Steward is watching N recurring gifts"

## Clicks to try for the next three nights
1. As a **staff member without Major gifts** (in org_stagewalk): open Settings. There is no Billing tab. Type
   `/app/settings?section=billing` in the address bar: Settings opens on Organization, not Billing.
2. Same person, Home: there is no Major gifts card, and no figure of open asks anywhere on Home or its rail.
3. Same person, Donors: no Giving strength column, and no "Sort: giving strength" in the sort menu. Engagement is
   still there. Open a person: the scores card shows Engagement and "See why"; no Giving strength.
4. Same person, Atlas: ask "How much is in the pipeline?" It answers in one sentence that the Major Gifts page is
   for admins and staff with the Major gifts permission. Ask "Who should I call this week?": it answers as usual.
5. Same person, Tasks → Everyone: it shows everyone's tasks (by design; the Team table now says so).
6. As an **admin**: tick Major gifts for that staff member on Team. Have them reload: the Major gifts card is on
   Home; "Open the pipeline" opens the Major Gifts page on the pipeline; Donors shows Giving strength. Untick it
   (off the happy path): on their next reload all three are gone again.
7. As an **admin**, Settings → Billing: the plan, price and records show as before.

## What could have broken nearby
- Every page's banners that read the plan (trial days left, past due, canceled): staff should still see them.
- The donor profile's right rail and scores card for staff (it now has one score where it had two).
- Fundraising's section tabs for staff (one fewer).
- Re-engage on Donors for staff (one fewer column).
- Groups and saved Donors views that sorted by Giving strength, for staff: the sort is refused.

## Needs a write
- Clicks 1 to 6 need a staff account with and without the tick: **org_stagewalk only**, never Harborlight.
