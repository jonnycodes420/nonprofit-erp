# The fleet's messy import files (GATE-1 item 7)

Made-up people, every one. These are the shapes where follow-ups cluster (HOW-WE-BUILD.md): money typed
as text, a name written "Last, First" in one column, couples and titles in one cell, Excel serial dates,
and a pledge list that is not money received. Copied from `tests/fixtures/import/messy/` (TYPES-1's set,
`expected.json` there holds each file's key, which the table below repeats).

| File | Its trap | A right import |
|---|---|---|
| `12-last-first-one-column.csv` | "Langford, Harriet" in one Donor column; one row is a couple | 7 people, 1 household, 6 gifts, $1,425.00 |
| `13-mr-and-mrs-names.csv` | "Mr. and Mrs.", "Dr.", "&" in the name | 6 people, 3 households, 5 gifts, $985.00 |
| `14-amounts-as-text.csv` | "$1,000.00", "$250", "1k", "$ 75", "1,250.50" | 5 people, 5 gifts, $3,575.50 ("1k" is $1,000, never $1) |
| `15-excel-serial-dates.csv` | dates as 46056, 46057, … | 6 gifts, $2,075.00, dated 2026-02-03 to 2026-02-08, never the year 46056 |
| `20-pledge-list.csv` | a Pledge Amount column | 5 pledges, $2,500.00 promised, no gifts: $0 received |
| `21-cents-every-style.csv` | "$6,345.50", "6345.5", "6,345", "$0.99", "USD 75", "75." (MONEY-1) | 6 people, 6 gifts, $19,186.99: $6,345.50, $6,345.50, $6,345.00, $0.99, $75.00, $75.00 |
| `22-european-amounts.csv` | "1.234,56", "40,00", " 1 200,00 ", "2.500,00": every amount European (MONEY-1) | 4 people, 4 gifts, $4,974.56: $1,234.56, $40.00, $1,200.00, $2,500.00 |

**Who uses them.** The staging walk (`scripts/ci/staging-walk.js`, step 7) imports
`14-amounts-as-text.csv` into org_stagewalk as the walker after every merge, checks the receipt, and
undoes it. The fleet imports any of them in org_stagewalk (never Harborlight) from
`https://github.com/jonnycodes420/nonprofit-erp/tree/main/tests/fleet/fixtures/messy`, and undoes
each import when it is done. A fleet repro with its own file puts it in `tests/fleet/fixtures/<ID>/`.
