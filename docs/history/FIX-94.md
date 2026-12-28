# FIX-94 · The thank-you time counts the gifts nobody thanked (2026-12-27)

**Why.** Read in the code while planning, not found by the fleet. The line averaged the gifts that had been thanked, dated by
when they were thanked. Three gifts thanked the next day and 100 forgotten read "1 day".

1. **From the gifts, not the thank-yous.** `shared/numbers/thankLine.js` takes the gifts dated in the last 30 days and splits
   them into thanked and waiting. `thankBacklog.js` already knew which gifts wait; its tests are shared now (`OWED`), so
   waiting plus older is the header's number by construction.
2. **From the day the gift came in.** `created_at` started the time for every gift that had no `received_at`, so a check typed
   in three weeks late looked thanked at once. Whole days on the org's calendar replace elapsed hours.
3. **Every number opens.** The total and the thanked count have a source of their own (`gifts-to-thank`); the waiting ones open
   `unthanked`. The server words the line once and hands it over in pieces, so no screen builds the sentence.

**Chosen.** Home reads only the count of cards to confirm (`/thank-yous/clock?only=waiting`), so the gift counts cost it
nothing. One gift alone has its own words ("The 1 gift from the last 30 days is thanked, in 20 days."): an average of one is
not an average. When some thanked gifts have no known day, the average is over the rest, as the definition behind it says.
