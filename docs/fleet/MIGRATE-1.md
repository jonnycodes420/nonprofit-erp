# MIGRATE-1 · For the fleet

**The rule, said once:** after a migration, the director can sign one sheet showing her old system's totals beside Steward's,
with every difference to the cent named and opening its rows.

**Surfaces changed:**
- **Settings → Imports**, and **Settings → Organization**: a **Verification sheets** card.
- **The sheet**, `/migrations/<id>`: the totals, by year, by fund, the top 25 donors, the old system's reports, the files with
  their SHA-256, signing and signed copies.
- **A spreadsheet import** now keeps each money row of the file and each file's SHA-256. Nothing new to press there.

**Clicks to try for the next three nights (all but 1 need a write: org_stagewalk only):**
1. Harborlight, once it is re-seeded: Settings → Imports → the DonorPerfect move. Right: it reads Signed, two differences (one
   dated in the future, one duplicate merged), nothing not explained, and each opens its rows.
2. **(Needs a write.)** Import a messy DonorPerfect gifts file, start its sheet, add a giving summary by year. Press every
   difference. Right: the rows add up to the number pressed, and the named differences plus Not explained add up to the Difference.
3. **(Needs a write.)** Sign with a name and a title, open the PDF. Right: the same numbers as the screen, the file names and
   SHA-256, the report's name and date, the signer and the time.
4. **(Needs a write.)** Edit one imported gift's amount, reload. Right: "Changed since signed on" the date, the new number on the
   screen, and the signed PDF still with the old one.
5. **(Needs a write.)** As the officer: the sheet opens and there is no Sign button. Name the officer as a signer as the admin, and
   it is there.
6. **(Needs a write.) Off the happy path:** Undo the import while its sheet is signed, then open the sheet. Right: it says changed, and
   the signed PDF still opens. Then put the same import into a second move. Right: refused, in words.

**What could have broken nearby:** the import preview's speed, Undo, erasing a person (their name leaves the kept rows), the
Reports → old reports page (one more way to head a donor-count column), and figures that show cents when they open.
