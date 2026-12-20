# FIX-72 · Every word, date and label reads true and looks finished

**Why.** The fleet's walk of 18 to 19 Dec 2026: "3 days ago" for yesterday, "You own 100 givers" that matched nothing, "Today 41"
over 41 overdue tasks, a blue signature on an ink letter, a button that covered what she needed to press.

1. **Days.** About twenty files each wrote "N days ago". They read `shared/numbers/ago.js` now, and a guard in
   `tests/fleet/W-1219-Words-01.test.js` fails a new copy. Stripe's card was a second fault: its status was worked out from the
   newest gift of either half, but the date it printed was the giving pages' own. `settleStripeCard` sets both.
2. **Labels.** Home's "givers you own" was its own query (anyone assigned who ever gave). It asks the Mine tab's count now.
   Analytics added up `recipient_count`, a stored copy; `sentCount` (shared/campaignKind.js) reads the delivery's own count, and
   the hub and the board pack do too. An event's sentence knows whether its day has come. "Overdue" replaces "Today" when that is
   all the card counts.
3. **/status.** The cadence was the middle gap between checks. The web and the worker each store one a minute, so the gaps
   alternate and the middle one is either side of 30 seconds: "about every 25" on staging, worse elsewhere. The spacing is now
   averaged over six gaps at a time, which is the same wherever the two fall, with stretches holding a missed run left out.
4. **Cards.** A giving source's first screen says it only reads. A connection's card and its manage panel draw one answer.
5. **Controls.** A template that can't open says so on its own card (the sentence stood at the top of a long page). Finance shows
   a dash, not the other basis's figure, until the new one lands. A dashboard's cards are drawn while its
   numbers are out, where a spinner stood. (Asking for them at the boot too put the main script over its 32 KB budget.)
6. **The eye.** The signature is drawn in ink as it prints, so an old blue one needs no new upload; this reverses LETTERS-1, which
   kept the pen's color. The Atlas button overlapped a right-edge control on every one of 22 screens measured, so the page
   reserves its margin (`--page-r`), and an editor over the whole screen hides it. The sidebar tightens on short screens.

**Worth keeping.** A median of alternating gaps is a coin toss. A number beside a list must be the list's count, not a query that
means nearly the same.

## FIX-72b, after the staging walk

The corner took 24px from the profile's column and its last tab was cut at 1440: a page that loses width needs its tightest row looked at,
not only its right edge. The same walk found the rail 6px tall under staging's banner and a dark label on green ("Start a journey").
CI's shard 6 then caught `polish9` §8 passing only on its retry: the product sets the header from the save's own answer, but the test gave the
repaint a fixed 300 ms. It now holds every re-read until the header is read, so time is out of it; with the save's update removed it is red.
The next run's shard 3 read Home's first look at 348 KB against 333, then 329 on its retry, on the same build. The 19 KB is the serif face: Home
asks for it as it draws, and it lands within some 20 ms of the moment the screen is ready, so it was counted by luck. `perf-app` now goes by when a
font was asked for: before Home's own code is in (the fault the bar is for) it counts, after it does not. 329 KB 5 of 5; with App drawn ahead of
Home again, 348 KB 3 of 3.
