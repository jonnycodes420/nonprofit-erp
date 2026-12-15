## SPLIT-5 · The import shape file becomes one module per job, and one per source system (2026-12-14)

Move only. `shared/importShape.js` (4,551 lines) is an index now; its 170 statements are in 15 parts under
`shared/importShape/`. It exports the same names in the same order, so no caller changed.

| Part | What it holds | Lines |
|---|---|---|
| `headers.js` | header and name normalisers, header tokens, money words | 129 |
| `cells.js` | dates, money, emails, the matching name, each column's convention | 302 |
| `flags.js` | flag, birthday and wealth columns; where every column went | 92 |
| `readText.js` | encoding, CSV records, the header row, totals and page lines | 353 |
| `columns.js` | column evidence, the money columns, the guessed mapping | 270 |
| `detect.js` | the file's shape, sheet roles, the link key | 267 |
| `owners.js` | the owner column, matched to staff | 151 |
| `people.js` | note flags, person or organisation, one record per person | 362 |
| `giftWords.js` | fund, stage, type, attribution, soft credit and tribute | 152 |
| `ledger.js` | the row builders, sustainers, grouping | 971 |
| `workbookCells.js`, `workbookSheets.js`, `workbookFields.js`, `workbookRows.js`, `workbookSubmission.js` | the workbook layer | 181, 380, 138, 547, 352 |

`shared/sheetRead.js` (1,906 lines) is an index the same way; its 107 statements are in 11 parts under `shared/sheetRead/`:
`words.js` 195, `cells.js` 77, `names.js` 154, `workbook.js` 47, `csv.js` 33, `tables.js` 128, `columns.js` 175,
`giftWords.js` 26, `events.js` 35, `plan.js` 1,092, `mapping.js` 69.

## Decisions worth knowing

- **The encoding reader is in `importShape/readText.js`, not `sheetRead/`.** It was in `importShape.js`, and the browser,
  setup and the history import all decode through it; `sheetRead/csv.js` starts from text.
- **`understand()` stayed one function** (967 lines, in `plan.js`). Cutting it would change it, and this was a move.

- **`importShape.js` held no source system.** The brief expected NPSP, Little Green Light and the rest inside it. They
  were in `exportShapes.js` (the one reader's columns), `migrationPresets.js` (the mapper's) and `sourcePresets.js`
  (statements), so a system was spread over up to two files and shared each with every other system. Each now has one
  module in `shared/importShape/systems/` with its `SHAPES`, `MIGRATION` and `STATEMENT`; the three files list them in
  the order they are tried and keep their functions. `npspPreset.js` and `mailchimpPreset.js` were already one system each.
- **The one import cycle stayed as it was.** `workbookRows.js` reads `parseExclusionValue` from `customFieldShape.js`,
  which reads the cell functions back through the index. Both at call time only. The 15 parts have no cycle among them.
- **A name two parts need, but the index never exported, is exported from its part on a line of its own at the bottom,**
  so every moved statement is the bytes it was.
- **The proof** is `scripts/once/split5-import-diff.js`: every fixture and 100 of TYPES-1's generated files through a
  main server and a branch server, comparing what the reader returns, the preview, the receipt and every row written.
  The receipt names ten people picked at random to check by hand, so `split5-same-ids.js` gives both servers the same
  random sequence; without it two runs of the same code differ. Its output is
  `docs/architecture/split-5-diff-importShape.md` and `split-5-diff-sheetRead.md`.
