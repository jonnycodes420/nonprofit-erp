## TYPES-1 · A soft credit can't become a gift, and a date can't become a note (2026-11-29)

Classes 3 and 4 of the seven (Jarvis, 29 Nov): types that cannot collapse into each other, and invariants the machine
checks on every run. The fleet's four files were not on the build Mac, so each case was rebuilt from the brief's words
and reproduced through the import API the screen calls (the reader, the commit, the database).

**What was found, and why:**
- **"The soft_credit row landed as a received $300 gift."** Four doors read a row's kind four ways. The one reader knew a
  soft credit only by a Status of exactly "soft credit"; a Type of `soft_credit` fell through to a gift. The old mapper
  knew "soft credit", "soft-credit" and "softcredit" only, so the underscore (and `pledge_payment`) was money; Gift
  history copied the cell. And a Type column whose other cells were Check and cash was read as Payment method, so a
  soft credit there was a gift again (found by the generator). Now one word rule (`shared/importRowKind.js`).
- **ISO dates became "On each gift's note", and choosing Date given was refused** with "no dates Steward can read:
  '2026-03-01'…". A column fitted the date role only when 80% of its cells read as dates; one "next Friday" beside one
  ISO date was 50%, so the column went to a note or a field, and her choice was refused naming a readable date. The same
  80% rule dropped a whole Amount column with two "TBD" cells, and the file imported as people with no money (found by
  the generator). Half is now enough; the cells that don't read are set aside by name.
- **"Read 12 rows" vs "11 rows = 8 + 3" vs "10 rows, 8 + 2".** The browser counted the grid (the header too) before the
  reader ran; the preview's headline counted gifts + pledges + set aside (no soft credit, no refund, no total line: a total
  line is set aside in the ledger but not in the reader's own list); the receipt's rows in were the same parts again, so a
  person-only row, a soft-credit row and a total line were in no count. One function now (`shared/importReceipt.js`).
- **The email-only row's real cause:** a row with one cell more than its header loses the extra cell silently and every
  column reads shifted; the name column was blank. The reason now says so, with both counts.
- **Deceased notes were never offered.** IMPORT-13's question listed a note only when it read like a preference
  ("asked for no more mail"); "Deceased 2024" doesn't, so it was offered on no file.
- **The schema allowed all of it.** Triggers now refuse a pledge as a gift everywhere, and, inside the one reader's commit,
  a date that is text, a credit as a gift, and a refund or payment pointing at nothing (checked at commit, since the one
  reader writes a refund's row and then points it). CI's first run showed why not everywhere yet: the gift form's
  "matching gift credit" rows (FIX-49), the old mapper's unlinked refunds, FLOWS-14's orphan refunds and a report
  fixture's legacy text date are all states other doors still write or old data still holds. Those doors are OPEN.

**Left OPEN at the cap:** the schema rules for every door but the one reader (the old mapper, the gift form's credit
rows, legacy text dates). IMPORT-12-R1 (a fully refunded gift read three ways on Lapsed, LYBUNT and the fiscal-year
tiles) was not reached. The walk saw its cousin on Home: after a $300 gift and a $100 refund, Drift says "Two gifts on
record, 8 days apart" and This week's five "$300 a year of giving", counting the refund row as a gift. No `--apply` repair for imports whose refunds were set aside (staging has one, in
org_stagefixtures): the census lists them, and undo plus a fresh import nets them. The old column mapper still writes a
date column mapped to Notes as text; the one reader is the default door.
