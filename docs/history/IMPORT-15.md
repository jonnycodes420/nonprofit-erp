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

**The check.** `tests/trans1-reimport.test.js` section 5 (`again` in `tests/lib/importedGiftChecks.js`), 64 checks through every door. 20 of the first 34 fail on main.

**What the separate review found,** all in this build's first version and all repaired:
- Somebody renamed in Steward came in again as a stranger, because their file still says the old name. Every name and email the record has had
  counts for its ID (`server/core/everyName.js`, from `person_changes`). A change made before that record began (December 2026) isn't known.
- Somebody new was saved with an ID that is another's. They get none.
- $50 of goods and $50 in cash were one gift. Money, goods and credits are three kinds (`server/imports/giftTwins.js`, now the one rule for
  all three doors, so the one-sheet door is right too).
- The same gift to another fund or campaign was skipped. It is asked about under "Same gift?". A renamed or merged fund is the same fund
  (`server/core/namesOfPlaces.js`), and a row that names none is the gift that is here. A gift an earlier import has still to write can't be
  asked about, so the row comes in.
- A file sent in parts used one saved gift once in each part. The run remembers which ones it has used.
- Second look: a file with the type in one column and the method in another lost "In-Kind" and "Stock" at the one-sheet door, so the workbook
  doubled them. The word is kept in the gift's note. Where one side says goods and the other doesn't say, it is asked about; the same row
  of the same file, saved before this, is still here. A gift moved to another fund in Steward is found by the fund the log says it left
  (`beforeChanges`, `server/core/importedGifts.js`); a move made outside Steward's own screens leaves no such line, and is asked about.
