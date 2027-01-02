# IMPORT-15 · A file's gift comes in once, and on the person its row names (2027-01-02)

**Why.** Three faults found in the separate review of FIX-269, all on main. The same gift by one sheet and then by a workbook was there
twice, and nobody was asked. A row with Bo's name and email but Ann's old ID put Bo's gift on Ann. A donor's own gift marked "Match
Eligible" was set aside as money nobody paid.

**What.**
1. **Once by any door** (`server/imports/earlierTwins.js`): a workbook and a gift-history file leave out a gift an earlier import brought in,
   matched one for one on person, cents and day, and the receipt says so.
2. **Whose ID** (`shared/sheetRead/whoseId.js`): an ID wins only when the row's name or email fits the person who has it. Otherwise the row goes
   by its email, then its name, then to somebody new. The one-sheet door asks "The same person?" where it isn't sure.
3. **"Match Eligible"** is a gift on a person and an unpaid match on a company (`shared/importRowKind.js`).

**Chosen.** Skip and say so, as the one-sheet door already did, not one question a row. This narrows BUILD-72's "keep all": twins inside one
file are still all kept, and a typed gift is still asked about. The cost: a real second gift of the same amount on the same day, sent in a later
file without gift IDs, has to be typed in. A married name at the same email, a nickname and a spouse's name still fit the ID.

**Not changed.** Gifts already doubled are left alone; Data Health and Undo are the ways to take them out. The notes and history import still goes by the ID alone.

**The check.** `tests/trans1-reimport.test.js` section 5 (`again` in `tests/lib/importedGiftChecks.js`), 34 checks through both doors. 20 fail on main.
