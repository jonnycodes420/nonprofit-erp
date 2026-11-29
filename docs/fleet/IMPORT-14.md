# IMPORT-14 · For the fleet

**Needs a write** on every check below: run them in org_stagewalk, never Harborlight, and undo each import at the end.

## Surfaces changed
- Import a spreadsheet (the preview): the "might already be in Steward" box (grouped questions, "Treat every remaining one as
  someone new"), the "N people already in Steward … See who" list, the "come back from the trash" line, the funds box.
- Settings, Trash: each row's "Restore brings back: …" line, the Restore confirm, the sentence after Restore.
- The import's write: a Type of Pledge, a Payment row, a Soft Credit column, the European (UTF-16, semicolon) file.
- The merge confirmation ("Lifetime giving is now …") and Home's "N thank-yous ready".

## Clicks to try for the next three nights
1. Import a 25,000-row file of people, then a file of 2,000 different people with different emails and names that differ only
   by numbers ("Scale2000 Donor 0001"). The preview asks at most a handful of questions, never offers a Scale1000 record, and
   "See who" lists every match with its reason. Scroll the whole preview: the counts do not change.
2. Off the happy path: with questions open, press "Treat every remaining one as someone new", then press it again to take it
   back. Import is held again until they are answered.
3. Undo the 25K import. Settings, Trash, find Donor 0003: the row says "Their 25 gifts ($…) were removed when you undid the
   import on …; import the file again to bring them back." Press Restore: the confirm says the same; confirm; the sentence
   says the same again and the profile shows $0, as it said.
4. Import the same 25K file again: the preview says "999 people come back from the trash instead of being made again". After
   import, Everyone has 1,000 Scale1000 people, each once, and the gifts are back to the cent. Undo it: they go back to the trash.
5. A plain CSV with Type "Pledge" for $600 and a later "Payment" of $200 for the same person: their Pledges tab shows $600
   with $400 open, Lifetime $200. A Soft Credit column naming someone on no row: that person exists, with the soft credit on
   their profile and $0 Lifetime.
6. Merge two people who each have two scheduled December gifts: the dialog's Lifetime equals the kept profile's Lifetime.
   Home's "N thank-yous ready" equals its own detail line and Reports' backlog.
7. A European export (UTF-16, semicolons, 1.234,56, 15.03.2026): Renée Lacroix's €1.234,56 lands as $1,234.56 on Mar 15,
   2026. A file of unreadable bytes is refused in one sentence. A fund the org doesn't have is asked, never created unasked.

## What could have broken nearby
- Check capture and Atlas's name lookups read the same matcher (`donorMatch.js`): a name with numbers now matches only the
  same numbers.
- Every Trash restore (the Donors list, a profile's Undo toast) reads the new sentence.
- The Imports list and an import's Undo (the trash rows now carry what the undo removed).
