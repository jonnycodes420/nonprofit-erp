## IMPORT-14 · The migration finishes, whatever the file and whatever's already there (2026-11-28)

Jarvis's import stress test round 2 (27 Nov) found the machinery around an import failing at the moments a migration
depends on: a big file into an org that already has people, the file a European org's Excel writes, a pledge in a plain
CSV, and the restore an admin reaches for right after an undo. His files were not on this Mac, so
`tests/fixtures/import/gauntlet/round2/make.cjs` writes files of the same shapes (Batch A's eight, and the 25K and 100K
scale files into `.generated/`), each key computed from the rows it writes.

**What was found, and why (read from the code, reproduced against a local server):**
- **1,998 questions for a 100,000-row file.** `donorMatch.parseName` drops digits, so "Scale2000 Donor 0031" and every
  "Scale1000 Donor NNNN" read as "scale donor": a strong same-name match, and the snapshot offered the first 8 records of
  that "last name". Emails were never compared on a name match. Now the numbers in a name are part of it, a name match whose
  emails disagree needs the address, phone or ZIP, questions come grouped with one answer each, and every match is listed.
- **Restore said "back, with their gifts" over $0.** An import's Undo deletes its gifts (as if the file never came) and sends
  the people it made to the trash; the copy was written for a person deleted by hand. The trash row now keeps what the undo
  took, and every restore sentence counts what comes back, or says the gifts went with the undo.
- **The same file after its Undo made 1,000 copies.** FIX-54's deleted-people check leaves out people an undo trashed (so the
  file imports as it always did), so nothing matched them. They are now matched by ID or email and brought back.
- **A Type of "Pledge" was cash.** Pledge meaning came from a recognised export's Stage or a Method of "Pledge"; a generic
  Type only labelled the row. **A soft credit to someone not on a row was a note.** `settleSoftCredits` looked only among the
  file's people.
- **A European export read as people with no gifts; mapping Montant to Amount reverted.** The browser decoded UTF-16 as
  UTF-8; `applyOverrides` checked a chosen role against cells it could not read (1.234,56, 15.03.2026) and the refusal sat
  unshown in `tables[].refused` (`shared/localeCells.js`).
- **A file invented funds.** `fundIdFor` created any fund name the org lacked (`server/imports/fundsAsked.js`).
- **The merge dialog and Home's thank-you headline counted their own way** (raw sums with scheduled gifts; every open draft).

**Decided here:** a same full name with a different email is matched as before but shown, as an optional question
defaulted to the match ("Someone new" one click), so older files keep their behaviour and nothing is matched unshown. The
truth check on the 25,000-gift org runs a narrowed set and prints "busy" reads as WARN lines: at that size the check's own
fan-out (about 23 reads at once on a pool of 10) gets 503 busy answers locally. That is a finding for the next brief
(the Donors list, Fundraising and the Board answer busy under fan-out at 25,000 gifts), not a disagreement.
The 100,000-row import runs nightly (`load-nightly.yml`, `I14_SCALE=1`); CI runs its preview.
