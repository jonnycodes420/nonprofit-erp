# SPLIT-5 · For the fleet

SPLIT-5 moves the code that reads an imported file into smaller modules: one part per job in `shared/importShape/` and
`shared/sheetRead/`, one module per source system in `shared/importShape/systems/`. It is a move only: no question, sentence, figure or row
changed. Every fixture file was read and imported by main and by the branch, and the preview, the receipt and the rows
were the same. A difference you find on these screens is a regression from the move, so please report it.

## Surfaces changed

None on purpose. These screens read the code that moved:

- **Import a spreadsheet** (Donors → Import, Settings → Imports, and the file box in setup): the preview, its questions,
  the headline and the receipt.
- **A workbook with several sheets**: the screen that shows each sheet's role, and its receipt.
- **Settings → Imports**: each past import's receipt, and its Undo.
- **Donor history import** (notes and activity files) and **Lost & Found** on the public site: both read files with the same reader.
- **Deposit a batch of checks**: names and amounts typed on the sheet are read by the same functions.

## Checks

- **SPLIT-5-F1 (reads only; no upload).** Open **Settings → Imports** and open an import that is already there. Right:
  the receipt's first sentence reads "N rows in the file = …" and ends with ✓, the parts add to N, and the dollars given
  match the total of the gifts it lists. Close it and open it again (second click): the same words and figures.
- **SPLIT-5-F2 (needs a write and an upload: org_stagewalk only).** Donors → Import, choose a file saved as `typed.csv`
  with exactly these lines:

  ```
  Name,Email,Amount,When,Type
  Ava Rook,ava.rook@example.test,300,2026-03-01,gift
  Ben Ostler,ben.ostler@example.test,300,2026-03-01,soft_credit
  Cal Nyberg,cal.nyberg@example.test,500,2026-04-02,pledge
  Cal Nyberg,cal.nyberg@example.test,200,2026-05-02,pledge_payment
  Ava Rook,ava.rook@example.test,-100,2026-03-09,refund
  Dora Penhale,dora.penhale@example.test,60,next Friday,gift
  TOTAL,,1260,,
  ```

  Right: "When" is read as the date with no question about it, and "next Friday" is set aside by name. After Import the
  receipt says "7 rows in the file = 1 gift + 1 pledge payment + 1 refund + 1 pledge + 1 soft credit + 2 set aside ✓".
  (That sentence is on the import's receipt in Settings → Imports; the result screen words it differently.) Ben Ostler's
  Lifetime is "—" (no gift). Off the happy path: press **Undo** on the import. Ava, Ben and Cal are gone (Dora's only row
  was set aside, so she never came in) and Home's totals are what they were.
  Known before SPLIT-5 and not a regression: the receipt counts Ben's soft credit, but his profile shows none, because the
  file names no gift for it to stand on.
- **SPLIT-5-F3 (needs a write and an upload: org_stagewalk only).** Upload `tests/fixtures/import/systems/bloomerang-transactions.csv`
  from the repo. Right: the preview says "Read as a Bloomerang Transactions export." and asks nothing about its columns.
  Do the same with `quickbooks-sales-by-customer.csv`: "Read as a QuickBooks Sales by Customer export." Cancel both
  without importing (the off-path step): nothing is added to Donors.

- **SPLIT-5-F4 (half 2; reads only, no upload).** Settings → Imports, open an import of a workbook with more than one sheet.
  Right: its sentence adds up and ends with ✓, and every row set aside has a reason. Press Back, open it again: the same.
- **SPLIT-5-F5 (half 2; needs a write and an upload: org_stagewalk only).** Upload
  `tests/fixtures/import/gauntlet/round2/a1-european-utf16.csv`. Right: the preview says "4 rows: 4 gifts $14,060.06 to
  bring in, 0 set aside.", and the accented name reads "Émile Garnier" (no "Ã" or "?"). Off the happy path: change one column's role in the preview, change it back, and
  the headline is what it was. Cancel without importing.

## What could have broken nearby

- Settings → Data health and the setup helper ("Set up Steward for me"), which read files with the same functions.
- The wealth screening file, the grant list import and the Mailchimp preset, which share the header reader.
- Custom fields on an import: their dates and amounts are read by the moved cell functions.

## Needs a write

F2 and F3 need an upload and org_stagewalk, never Harborlight. F1 only reads.
