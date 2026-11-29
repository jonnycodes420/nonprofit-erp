# LEDGER-1 · For the fleet

**Surfaces changed:** Home → **Major gifts** card (stage counts, a "beside it, N lapsed" figure, and the line "N people are in the
pipeline; M more on a board are Lapsed, counted beside it. Every fundraiser's board."); Major Gifts → **Pipeline** board (a count
line and the definition above the columns, "Lifetime $X" on each card, the Lapsed column titled "Lapsed · not in the pipeline",
each column's "$X asks" from the server); Home's **Pipeline Funnel** (same numbers, computed in one place); **Drift** on Home and
People → Drift (heading counts and "at risk" are the listed rows; a new line "N more people who have drifted were reached in
the last 30 days ..."); Home → **Year-end so far** card's goal line ("<goal>: $X raised toward its $Y goal (Z%) ... the figure
above is every gift since Nov 1"); Home → **Thank-yous** and the thank-you queue (the draft names the gift's amount, date and
fund as the gift row holds them now); Home → **This week's five** (each row's words come from today's deck); Reports →
**Acknowledgment backlog** (a page's foot reads "This page only (gifts 1 to 50 of N)"); every figure drawer that pages.

**Clicks to try for the next three nights:**
1. Home → Major gifts card: note each stage's count and the Lapsed figure. Open the pipeline → choose **All portfolios** (admin).
   Each column's count is the card's number for that stage, and the line above the board says the same total. On **My
   portfolio**, the line also says "Every fundraiser's board: ..." with Home's total.
2. On the board, pick any card and open the person: the card's "Lifetime $X" is the profile's Lifetime. A card with "$X ask"
   has an open proposal for exactly $X on the profile's Major gifts tab.
3. People → Drift: count the rows under "past their own pattern"; the heading's number is that count, and its "at risk" is
   the "usually $X" figures on those rows added up. Same for Early signs.
4. **(Needs a write: org_stagewalk.)** On a drifting row press Done, log "called". The person leaves the list, the heading
   drops by one and its at-risk drops by their usual gift, and the line "1 more person who has drifted was reached in the
   last 30 days" appears. (Off the happy path: Skip instead of a note; the same happens.)
5. **(Needs a write: org_stagewalk.)** Record a $2,608 gift, then open the gift and change it to $2,686.20. Home's thank-you
   card (or the queue): the draft says "your gift of $2,686.20", never $2,608. Change its fund: the draft names the new fund.
6. Home → Year-end so far: if a goal bar shows, its line names the goal's own raised figure, which is not the big
   "Given since Nov 1" figure above it unless every gift since Nov 1 went to that goal.
7. Reports → Acknowledgment backlog with a range over 50 gifts: page 1's foot says "This page only (gifts 1 to 50 of N)"; press
   Next through every page: no donor, amount and date appears twice, and the head's total is the pages added.

**What could have broken nearby:** the Pipeline Funnel and the Donors list's stage filter (both read stage counts); the
Major Gifts dashboard tiles (unchanged, but on the same page); Home's drift hero and its "Everyone drifting has been
contacted" empty state; Insights' Drift tab chip; every figure drawer (its paging order now ends on the whole row);
Atlas answers about drift counts; the thank-you queue's Open in my email and Mark sent.

No secrets, no customer names, nothing from prod.
