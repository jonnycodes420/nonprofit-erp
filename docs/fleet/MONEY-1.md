# For the fleet · MONEY-1 (30 Nov 2026)

Every amount Steward reads (a file, a typed gift, a deposit, a voice memo, a meeting note, Atlas) is now read to
the cent by one reader. Give each check its own verdict line (`- MONEY-1-F2 PASS: …`) or one for the build
(`MONEY-1 verdict: PASS`).

**Files, in org_stagewalk only:** `tests/fleet/fixtures/messy/21-cents-every-style.csv` and
`22-european-amounts.csv` (made-up people; keys in that folder's README). Undo each import when you are done.

## Surfaces changed
- **Import** (the one reader, and the workbook path's gift sheet): amounts with cents land to the cent; a European
  amount is read only when the file's other amounts are; a stray one is set aside with its reason.
- **Atlas**: a gift, pledge or deposit said with cents ("$6,345.50") is readied with the cents.
- **Record a gift** (the form on a profile): "$6,345.50" typed with the dollar sign and comma is accepted.
- **Voice memo** and **meeting note** chips; **Capture a check** card; **Giving page editor** suggested amounts;
  **Membership levels**; admin **quotes** and **orders**; the public free tools page: all read through the same reader.

## Checks
- **MONEY-1-F1** · Needs a write (org_stagewalk). Import `21-cents-every-style.csv`. The preview and the receipt
  read 6 gifts, **$19,186.99**. Open Alma Arkwright: one gift of **$6,345.50**; Dell Dunmore **$0.99**; Fenn
  Foxworthy **$75.00** ("75."); Esme Elderkin **$75.00** ("USD 75"). Then **Undo**: the six people are gone and
  Everyone is back to its count.
- **MONEY-1-F2** · Needs a write (org_stagewalk). Import `22-european-amounts.csv`: 4 gifts, **$4,974.56**
  (Gale Greythorn $1,234.56, Hale Hartwick $40.00, Ivo Inchcombe $1,200.00, Juno Jessamy $2,500.00). Undo it.
- **MONEY-1-F3** · Off the happy path, needs a write (org_stagewalk). Make a copy of `21-cents-every-style.csv`
  and change one amount to `1.234,56`. Steward asks which way the file writes money; answer "1,234.56 (a point
  before the cents)". That row is set aside and listed with its reason; the other five land to the cent. Undo it.
- **MONEY-1-F4** · Needs a write (org_stagewalk). Open Atlas and say "<a person in org_stagewalk> gave $6,345.50
  today". The card Atlas readies says **$6,345.50**, never $6,345. Approve it, check the profile shows $6,345.50,
  then Undo from the card. Then ask Atlas "how much did we raise from $6,345.50 gifts": whatever it answers, any
  amount it repeats back is $6,345.50.
- **MONEY-1-F5** · Needs a write (org_stagewalk). On a profile, Record a gift typed as `$6,345.50` (with the
  dollar sign and comma): it saves as $6,345.50 and the receipt (if receipts are on) shows $6,345.50. Delete the
  gift afterwards. Typing `6345,50` is refused with a sentence, never saved as $634,550.

## What could have broken nearby
- Anything reading an amount typed by a person: Record a pledge, Edit a gift, Record a refund, recurring amounts,
  Ledger entries, membership level prices, the giving page's suggested amounts.
- Every import shape: the people list with totals, the year-columns history, the two-sheet workbook, bank and
  Venmo statements, the deposit sheet, the check capture.
- Atlas deposits ("record a deposit of $6,345.50"), voice memos and meeting-note chips.
- Undo of a big import (item 4 of this build changed how fast it runs; see the report).
