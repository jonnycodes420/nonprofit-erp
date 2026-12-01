## HONOR-1 · An import never overrides a person (2026-12-01)

Class 3 (types that can't collapse), the fails NUMBERS-13 left in imports (Jarvis, night of 30 Nov). The brief gave no
fleet IDs, so they are filed as W-1201-Imports-01 to 06. Each was reproduced first through the calls the import screen
makes, on a local server with made-up files in the fleet's shapes.

**What was found, and why:**
- **Deceased and do-not-contact notes were ignored.** IMPORT-13 listed such notes under "Mark them as the notes say",
  unticked, and set nothing unless she ticked it. Nobody ticks a box on the way past, so the default import left a
  deceased donor with "Email them". "Asked not to be contacted" was not read as a flag at all. Now each flag a file
  carries (a Deceased, DNC, Do not mail or No email column, or a note's plain words) is one grouped question, ticked by
  default, the way an unknown fund is asked (`shared/importPersonFlags.js`). A note is never applied unseen: it is on the
  question with its row. The write only ever adds a flag. This reverses IMPORT-13's "never ticked for her" by the brief's
  decision; `tests/lib/import13Checks.js` says so.
- **A soft credit whose gift was in an earlier file made a $0 contact.** The reader looked for the gift in its own file
  only, and the row's person was created before that look failed. Now the server looks among the org's gifts (by the
  gift ID the row names, else the one gift of that amount on that day from someone else) and the credit lands as a
  `gift_soft_credits` row; one that finds nothing is set aside in plain words and its person is left out of the plan
  (`server/imports/softCreditsHeld.js`). Undo removes the credits it put on gifts that were already here.
- **An undone import forgot its gift IDs.** The changed-amount check read live gifts only, and Undo deleted the gift.
  `import_gift_ids` now keeps every external gift ID an import writes (and Undo writes any it finds unrecorded, so other
  doors and older imports are covered from now on), marked undone, never deleted (`server/imports/giftIdLedger.js`).
- **A junk file got the mapping question.** The reader's "nothing" question is a mapping screen; for a file with no
  column readable as a name, email, amount or date it is now one sentence, and the commit answers 422.
- **An email in the Name column was "the amount '2026-11-17' is not a number".** Now a cell that is only an email, in the
  name column or alone on its row, is a row with only an email, asked about; with "Use the email as their name" and no
  readable amount it is a person with no gift. A short row no longer "reads shifted"; only a row wider than its header does.
- **The receipt did not foot to the file.** "File $245" was what the reader counted. The receipt now starts from the
  file's own Amount column and names each part it left out (`server/imports/fileTotal.js`).

**Existing rows:** people already imported with such a note and no flag are counted by
`scripts/ops/honor1-census-readonly.js` and repaired, dry run first, by `scripts/ops/honor1-repair.js` (Jonathan's to
run; it skips imports from HONOR-1 on, where a "no" is hers). Soft credits set aside before are counted; undoing and
re-importing that file attaches them. Gift IDs of imports undone before HONOR-1 left no trace and cannot be recovered.
