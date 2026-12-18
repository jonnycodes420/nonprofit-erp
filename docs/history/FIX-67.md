# FIX-67 · Reports, Home and /status say one consistent thing

**Why.** Jarvis's walk of 18 Dec 2026: SYBUNT counted people who gave last year (they are LYBUNT), and its count and
sentence disagreed. LYBUNT in calendar mode still said fiscal years. Retention read "15.2%" in one place and "17% (160 of
952)" on the Board. The Annual report (793 donors) and Year over year (816) named no period. Restricted read $0 with no
reason given. This week's five put Wrenfield above Fenwick ($26,175), Undo and Reopen needed a reload, and the Thread showed
Ledger Recheck One twice. /status claimed a cadence it never measured, a journey card said one length and its detail
another, and the Finance bridge's help text used different signs from its pledges line.

1. **SYBUNT.** `shared/numbers/bunt.js`: SYBUNT is a gift before the prior year and none in the prior year or this one.
   The report, its figure sentence, the group page and the Groups starter read that one rule. `populationSentence(id,
   yearMode)` gives the calendar-year words. An audit of every report definition found two names that said something
   other than what they counted: SYBUNT ("Gave before last year, not last year or this") and "Donors by fund" (which
   counts gifts; now "Gifts by fund this year").
2. **One retention.** `shared/numbers/retention.js` (the window and the count) and `shared/retentionWords.js` (the sentence
   and the whole-percent rounding). The Board, Fundraising's fiscal choice, Your dashboard's tile (it showed the Retention
   report's last completed year under words about this year), Home and the board pack read the `retention` figure. Annual
   and Year over year name their kind of year and say why they differ. Each designation row says its fund's setting.
3. **This week's five.** `shared/numbers/atStake.js` is one stake rule. Rows show largest first, and the stake shown is the
   stake ranked. The five re-reads on changes, so Undo and Reopen need no reload. `shared/numbers/onePerson.js` folds
   records sharing an email into one Thread line.
4. **/status** measures its cadence from stored runs (`server/admin/statusCadence.js`), and a card with fewer than three
   stored runs says so. Quiet days and unmeasured days follow one rule, said once.
5. **Journeys.** `shared/journeyShape.js` gives one `touchesWords` to the card and the builder. Day N means N days after
   the start, and the start reads "Same day". No stored offset moved.
6. **Finance bridge.** The help text is built from the same signed parts as the line.

Lesson: a truth check (`tests/lib/reports6Checks.js`) had pinned the tile to the report's last whole year, which is the
mismatch the brief reported. When a rule changes, read the checks that pin the old one; don't trust their green.
