# FIX-61 · Four quarantined suites were four real bugs (16 Dec 2026)

Four suites had been excused since 7 December as flaky. None was. Each time, the suite was right and Steward was wrong, or
the check's own key was.

- **The blank page was the page waiting for two answers with nothing drawn.** /app/majorgifts and /app/pipeline land on
  Fundraising before `/me` and the rail's layout say whether Major Gifts is theirs, and until then the section rendered null:
  frame, 49 nodes, no words. On a loaded runner that outlasted the check. It says Loading now from the first frame, and a read
  that fails says so; before, a failed pipeline looked like a pipeline with nobody in it. **POOL-2.md names shared database
  connections as the cause and then rules them out; it was neither them nor the pool. Read this one instead.**
- **The hang was the browser's, not the server's.** Leaving a page aborts its reads, and the client, hearing "the bundle
  failed", asked for every read in it again, some thirty, from a page already on its way out. The browser kept those sockets
  for a document that was gone, and the next page's `/me` queued behind them for 30 seconds with nothing in any server log. A
  page that is leaving asks for nothing until it is back. Three of ten on main with the reads held 800 ms; none of 150 after.
- **$599,413.78 was pledges and split totals.** DonorPerfect writes a split gift as a main row and its parts, and a pledge as
  a row with an amount. "Your file" added every amount, so a perfect import could never agree, and the suite accepted any
  difference the page could name. Both are named beside the total now. **"1 differ" was a second bug:** the page guessed which
  of two equal gifts a refund took back, and guessed the first where the importer takes the latest, so it depended on which
  ten donors it drew. **And the truth check's own key was wrong for households:** it counted a member whose only gift had been
  refunded as a giver. Eight of 927; it read four at random.
- **The delete's 500 could not be replayed from its printed seed**, because the suite picked gifts by random id. It picks by
  when and how much now. The cause: a gift Stripe refunded in full left its id on the day's shared thank-you draft, and
  deleting the draft's first gift moved the draft onto a row that was not there.
- **Atlas's false sentence was the smaller half.** With the model refusing, 48 of the 54 eval questions got something wrong,
  and the worst were not "I can't answer that" but confident: the Scholarship Fund question got every fund's total, "between
  July 1 and today" got today's. The readers from before AGENT-6 were still answering. A look that fails stops there.
- **Home had grown by parts it never draws.** One line on Home pulled in Settings' whole mail screen; one sentence pulled in
  the scores' working. The panel Ask opens and the Dashboard's funnel came
  too. A real phone's load went from 264 to 252 KB of JavaScript and 337 to 326 KB in all, budget untouched. **Measure the load, not the
  build:** the build's own sums said 7.3 KB when a browser saved 3, and the first cut, smaller, was 0.29 s slower than main,
  because a phone fetches six files at a time and it had made four more small ones. lib/homeInShell.js puts those back in App.
- **A listener drawn on one tab is a dead button on the other seven (FIX-61b, 17 Dec).** smoke-walk went red on #795: the
  meetings under Coming up did nothing. The rail shows beside every tab, but the card that heard the press was drawn on
  Activity alone, for the next meeting alone, and only answered once. The profile hears it now, turns to Activity and opens
  the meeting asked for. The walk met it one run in several; lag1's L7 presses each meeting on four tabs and meets it every time.
