# MAIN-FIX-DATES1-EVENING · The dates suite went red every evening from 7 PM (29 December 2026)

`dates1` failed three of FIX-206's checks (§1, §11, §16) on every run from 7 PM to midnight in New York. Its made-up organizations
are on UTC, but the test took "today" from New York, a day behind UTC in those hours, so "the next morning" had already passed.
The test now takes the day in UTC, as those organizations do. Found and repaired by two builders the same evening.

The same repair reached main first in PR 1146. This PR keeps that version of the line.
