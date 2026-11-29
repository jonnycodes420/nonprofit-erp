# TYPES-1 · For the fleet

**Needs a write** on every check below: run them in org_stagewalk, never Harborlight, and undo each import at the end.

## Surfaces changed
- Import a spreadsheet: the preview's headline line (rows, gifts, refunds, pledges, soft credits, people with no gift,
  set aside), the column map (Date given, Amount), the set-aside list's reasons, the "notes read like …" question, the
  "Review N set aside first" button, the opening line while a file is read.
- Settings, Imports: the receipt's rows line and its PDF ("Download receipt").
- Gift history import: a soft credit, pledge or negative row is set aside by name.
- The database: a gift's date, a soft credit, a pledge, a refund, a pledge payment (any screen that writes a gift).

## Clicks to try for the next three nights
1. Import a CSV with columns Name, Email, Amount, Date, Type and rows: Ava $300 2026-03-01 gift; Ben $300 2026-03-01
   soft_credit; Cal $500 2026-04-02 pledge; Cal $200 2026-05-02 pledge_payment; Ava -$100 2026-03-09 refund; a last line
   TOTAL 1200. The preview reads "6 rows: 2 gifts $500 to bring in, 1 refund -$100 against its gift, 1 pledge $500
   promised, 1 soft credit (recognition, not money), 1 set aside." Import. Ben's profile: Lifetime $0, a $300 soft credit
   on Ava's gift. Cal's pledge shows $200 paid. Settings, Imports, the receipt: "6 rows in the file = 1 gift + 1 pledge
   payment + 1 refund + 1 pledge + 1 soft credit + 1 set aside ✓", and the PDF says the same line.
2. Import a file whose Date column holds ISO dates and one "next Friday". The column map says Date given; the preview
   sets "next Friday" aside as "a date Steward couldn't read"; no gift's note holds a date. Change the column to "On
   each gift's note" and back to Date given: the preview changes at once and the choice sticks.
3. Off the happy path: Undo the import from check 1. Ben, Ava and Cal go to the trash; Fundraising shows $0 more than
   before; the soft credit is gone. Import the same file again: the same receipt line.
4. A people file with a Notes column saying "Deceased 2024": the preview asks "1 note reads like deceased …", defaulting
   to Leave them as they are. Choose Mark them as the notes say, import: the person is marked deceased and gets no draft.
5. A row with one extra comma (`,eve@example.test,40,2026-05-05,gift,extra`): set aside as "only an email … this row has 6
   cells where the header has 5, so its columns read shifted".

## What could have broken nearby
- Every import's receipt line and the Imports list's "Does not reconcile" flag (they read the same footing).
- Recording a gift, a refund or a pledge payment by hand, Stripe gifts, deposits, grant payments: the database now
  refuses a pledge payment without its pledge and a refund without its gift.
- The old column mapper and the workbook import (their Type words go through the same rule).
