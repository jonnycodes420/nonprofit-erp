FIX-67-F1 · SYBUNT: nobody in it gave last year, and the count matches the sentence.
FIX-67-F2 · LYBUNT in Calendar mode: the definition says calendar years.
FIX-67-F3 · Dashboard and Board show the same retention, with the same sentence.
FIX-67-F4 · Annual report and Year over year each name their period. If the counts differ, each says why.
FIX-67-F5 · This week's five is ordered by dollars at stake, with Fenwick above Wrenfield.
FIX-67-F6 · Done, then the toast's Undo: the person is back. Reopen: they're back with no reload.
FIX-67-F7 · /status says about every 30 seconds, matching its stored counts.
FIX-67-F8 · First gift journey: the card and the detail both say 3 touches, and Day 3 runs at 3 days.
FIX-67-F9 · The Finance bridge help text matches the pledges line to the cent.

# FIX-67 · For the fleet

**The rule, said once:** every definition a report prints matches what it counts, the same measure reads the same
everywhere, and This week's five ranks by dollars at stake.

**How to reach each one on staging (org_stagewalk, Harborlight):**
- F1: Reports › Who stopped giving › **Gave before last year, not last year or this** (the SYBUNT report's new name). Its
  header says "N donors gave before <last year>, but nothing in <last year> or <this year>"; no row's "Gave in their last
  year" is last year. Compare with LYBUNT: no name is on both. The Groups starter "Gave some year before, not last year or
  this year" plus those it leaves out equals the report.
- F2: Reports › LYBUNT › **Calendar**. Folded to households the sentence has no year word; press "One row per person" to
  see "gave in the last calendar year". The dotted LYBUNT word's hover says calendar too. Fundraising's LYBUNT chip in
  calendar mode says calendar.
- F3: Reports › Your dashboard › **Retention** tile ("Retention this fiscal year so far"), Reports › Board › People ›
  **Retention**, and Reports › Fundraising › Retention › **Fiscal year**: one percent, one sentence. Home's rate is the
  same. Last fiscal year's whole year (Home's line under the rate, the Retention report's rows) is named as that year.
- F4: Reports › Annual report: "Counted in calendar years: 2026 is Jan 1, 2026 to …" and, in calendar mode, why Year over
  year differs (it counts fiscal years). Year over year's sentence ends "These are always fiscal years…".
- F5: Home › This week's five: the stake beside each name (ask, gifts waiting for thanks, the last 12 months, or for a
  lapsed person the 12 months up to their last gift) descends; Planned moves last.
- F6: Done on a card, then **Undo** on the toast; then Done and **Reopen** in the done strip. No reload either time.
- F7: /status: the opening line and each card's cadence are measured from stored runs ("about every 30 seconds"); the
  Stripe card says the guard's real cadence. A card with fewer than three stored runs says "not measured yet".
- F8: Journeys › First gift thank-you by amount: the card and the builder both read "3 touches over 1 week. One is for
  each size of gift, so each person gets 1 touch." A step labelled Day 3 is 3 days after the start; the start reads
  "Same day".
- F9: Finance › the bridge (Fundraising + … = Finance): the help text says "Of the −$X: …" with the same sign and cents as
  the line, then each part with its own sign.

**Surfaces changed:** Reports (SYBUNT, LYBUNT, Annual, Year over year, Your dashboard, Board, Fundraising), Groups
starters (SYBUNT), Fundraising's LYBUNT chip, Home (This week's five, the Thread), /status, Journeys, Finance's bridge.

**What could break nearby:**
- SYBUNT counts drop on every org (LYBUNT people leave it). Saved groups "Saved from SYBUNT" will show drift once.
- Any old saved report or Atlas answer quoting the previous SYBUNT number will differ from today's.
- The Fundraising dashboard's Fiscal year retention can now be blank under the history floor, as the Board always was.
- Year over year and the Annual report write retention as a whole percent (it was one decimal).
- Journey step labels move by one day ("Day 3" is now "Day 2" for a step two days in); no stored schedule moved.
- The Thread folds two records sharing one email into one line.
