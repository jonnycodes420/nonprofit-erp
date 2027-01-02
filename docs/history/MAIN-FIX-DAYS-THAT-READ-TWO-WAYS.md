# MAIN-FIX-DAYS-THAT-READ-TWO-WAYS

Three reds, the tests' own: one on main since January 2, one due on January 5, one that midnight brings. Nothing in Steward changed.

- **`fix170-merged-funds` §1, "a connected company's gifts say Youth choir".** Its company writes today as MM/DD/YYYY. 01/02/2027
  is January 2 or February 1, and Steward never guesses: it asks which before the connection can be turned on. The test didn't
  answer, and didn't say that turning it on was refused, so its gifts stayed kept and unread. It answers now, as the screen asks,
  and what the first message became is part of the check. Red on any day from the 2nd to the 12th of a month, except when the
  month and the day are the same number.
- **`fix111-connect-anything`, the flat company.** The same, three days later: its gifts are dated three days back, so it was due
  to go red on January 5. They are dated on the newest day that reads one way, and the other kind has checks of its own: a sample
  dated 03/04/2026 is asked about and can't be turned on; on already, both gifts wait in sight, are counted nowhere, and one
  answer brings each in once.
- **`sends2` §2 and §3.** Its shifts are yesterday's and tomorrow's. A run that crossed midnight in New York found its reminders
  out of date. It runs at noon, on a stack of its own (`tests/lib/pinnedStack.js`, with the mail sink the suite starts).

Looked at and right: the other suites that write a day as MM/DD/YYYY type it into a date box, which reads the month first.
