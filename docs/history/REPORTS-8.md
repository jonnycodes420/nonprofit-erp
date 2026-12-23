# REPORTS-8 · A report you'd hand to the board

**Brief:** `_briefs/REPORTS-8.md`. **Class:** an export that looks like a database dump. **Product:** Core (Reports).

Every report opens on its answer, and what you download or print looks finished and foots to the screen to the cent.

## What was built

1. **The answer comes first.** One model of an open report, `server/reports/reportFile.js`, asks the report's own
   route in-process as the person asking (the screen's rows, permissions and privacy mode, for free) and makes the
   sentence, the chart and the next step from its figures. Six reports have their own (`SENTENCES`): Giving summary
   ("You've raised $X this year, $Y more than by this day last year. July is up $Z, more than any other month.", next:
   who gave last December and not yet this year), Gave last year not this year (next: the person who gave the most last
   year), Gifts by fund (next: gifts with no fund named), First-time donors (next: the new person who has given the
   most), Monthly givers (next: plans past due), Pledges outstanding (next: what is overdue). The page reads it from
   `GET /reports/open` (`client/src/components/reports/ReportAnswer.jsx`). A builder report (ready-made or saved) now
   opens on its answer too, and **Change in builder** opens its sentence; a standard report has no Change in builder,
   because the builder cannot express it.
2. **Download is a real spreadsheet.** `/reports/file.xlsx`, written by the server with write-excel-file. exceljs, the
   library the brief had in mind, fails the dependency audit (a high advisory in its unzipper, GHSA-2756-j7rr-9464);
   write-excel-file, xlsx-js-style and xlsx-populate pass, and write-excel-file does fonts, fills, borders, number
   formats, widths, a frozen header and several sheets with the fewest packages. Summary, the rows behind it, What this
   means. Text is always a string cell; a name like `=1+1` is never a formula (the CSV's `FORMULA_START`).
3. **Print.** `/reports/file.pdf` through the one report PDF renderer (`reportPdf.js`, which the old PDF_TWIN button and
   a saved report's PDF already used): logo and name, report, dates, the sentence, the chart, the table with its total
   row, the next step, page numbers, always light, in Steward's own type.

## What was learned

- **A PDF cannot carry the app's typefaces as they ship.** pdfkit registers a woff2 without complaint and then draws
  every glyph blank (the bars drew, no text did). The app's Besley and Jost are variable woff2 files; static TTF cuts
  (Besley 400, Jost 400 and 500) made with fontTools' instancer draw. They live in `server/assets/fonts/` because the
  server deploy ignores `client/`.
- **A figure drawn without its sign must keep the sign in its value.** reports4-foot, extended to walk every figure on
  the new sentence, failed "is the number on screen" for "$235.48 less than by this day last year": the sentence held
  `Math.abs(diff)` while the source said −235.48. The value is the source's; `abs` draws it unsigned.
- **A narrowed giving summary (a fund or a campaign) states last year's figure, not a difference.** The difference
  source has no narrowing, so it would have opened rows the sentence did not count.
- **Found, not fixed here (next brief):** `orgTime.orgReportYear` names a January fiscal year one year ahead (January
  to December 2026 is "FY2027"). The file name repeats what the screen says; the test checks they agree.

- **A file's name says its dates in words, like the screen.** The first cut named a report with no period
  `… - 2026-12-23.xlsx` and a custom range `2026-01-01 to 2026-12-23`: the very shape the brief came from. The new suite
  now refuses any `dddd-dd` in a name (planted: 4 red on the old code, green after).
- **The walk in Numbers found what the read-back could not:** a spreadsheet cuts a long line off at the table's edge,
  so the heading is two short lines (dates, then who made it and when); month cells read from the left and number
  headings sit over their numbers. On screen, the giving summary's old figure cards and events moved below the next
  step, so the page reads sentence, chart, table, next step, as the approved mockup does.

## Tests

- `tests/reports8-file-foots.test.js` (new, guards INV-2): for the six reports, the .xlsx read back (`tests/lib/readXlsx.js`,
  no library) has the screen's total to the cent, its second sheet adds up to its first, `=1+1` and `@Home Trust` come
  back as typed with no formula anywhere, money has $ and two decimals, a month is a date, the header is frozen, the
  name is clean, a private saved report's file is refused to a colleague. Planted: money written as `Math.round(v)` →
  10 red; a FORMULA_START text written as a formula → 6 red.
- `tests/reports4-foot.test.js`: the open answers of Giving summary, LYBUNT and Gifts by fund are walked like every other
  figure (every sentence, chart bar and next-step figure foots and is the number on screen).
- `tests/redteam.test.js` §1: a saved report's CSV and its .xlsx carry the formula-named person as text.
