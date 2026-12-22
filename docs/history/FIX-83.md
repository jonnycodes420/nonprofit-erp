# FIX-83 · When two totals differ, the page says why (2026-12-22)

**Why.** The fleet's night of 21 to 22 Dec on staging found numbers that were right and looked wrong. This build explains
gaps. It changes no total.

1. **The bridge line.** `shared/numbers/fundBridge.js` lists every row that is in one of two totals and not in the other,
   signed, each with one reason. The gap is the two figures on screen subtracted, never read from those rows, so a missing
   row shows as "has no row behind it" and is logged. Three kinds: a fund's Posted in and Received; Unrestricted and Posted;
   Posted (every fund, every year) and the default fund's Received (one fund, this year). The line opens figure source
   `fund-bridge`. On staging: $301.00 is gifts that name no fund; $27.50 is $40.00 other income less $12.50 paid out; $219.00
   is $70,550.00 posted to other funds less $70,331.00 waiting to post. Nothing was left unexplained.
2. **Lapsed.** A count of people whose board place is Lapsed says "Marked Lapsed" (`LAPSE_WORDS.marked`; Home and the search write their own words or take the server's, because CI measured Home's first look 2 KB over its 334 KB). Counts by last gift
   name their window. No rule changed.
3. **The migration sheet** compares gifts as they were brought over (`import_file_rows.was_*`). Later edits, merges, deletions
   and undone imports are listed under it. The 16 unsignable lines on the fleet's sheet are real: its report covers different
   gifts than its files. They stay unsignable. A sheet signed before this build that still matches is read as it was signed.
4. **"Something went wrong" after an import.** Sentry holds no staging events, so the fleet's own error could not be read.
   Reproduced in a browser: with the date box's code file dropped once, the whole Donors page was replaced by that message.
   Twenty-three parts loaded with a bare `lazy(() => import())`. All go through `retryImport` now, so the page and the import
   stand and only that part shows "Steward was updated. Reload". This is the one path found that matches; it is not proven to
   be the one the fleet met.
5. **Trash** read 184,371 = 184,387 deleted, less 2 erased and 14 merged. Right. Nothing changed.
6. **Receipts.** Search looked for a receipt through a live person's gift, so a statement (it names no gift) and a receipt whose
   person was in the Trash were found by nothing. The whole number finds them, says refunded or voided, and never finds an
   erased person's.
7. **A lone soft credit row.** A "Soft Credit" column holding dollars, in a file with no other amount, was read as a name, so
   the row became a $0 contact (`shared/sheetRead/columns.js`). It is read as the credit's amount and set aside when no gift
   matches. A contact list with phones or addresses and no dates is still a list of people.

**Tests.** New: `tests/fix83-bridges.test.js`, with a planted missing row. Extended, each red on main bff8e94: migrate1-sheet (8),
search2-everything (7), honor1-import-person (2), stale2 (the bare `lazy` scan).

CI also caught an old dead button: "+ Link someone" in Household and related, drawn while its picker was already open, did
nothing (smoke-walk passed only when a background request landed as it clicked). It is not drawn then, and the picker takes the cursor when it opens; polish8 §3 holds both.
