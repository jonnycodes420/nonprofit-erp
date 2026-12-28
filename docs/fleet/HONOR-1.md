# HONOR-1 · For the fleet

**Surfaces changed:**
- **Import** (the spreadsheet import window, from Donors → Import or a dropped file): the new questions "N people are
  marked deceased in this file. Mark them deceased in Steward?" and the same for Do not contact, Do not mail and Do not
  email, each with its rows under "See the rows", ticked by default ("Mark them …" / "Leave them as they are").
- **Import**'s button now says "· N deceased" beside "· N do not contact".
- **Import**: a file that isn't people or gifts shows "Not imported · This file doesn't have any columns Steward can read
  as people or gifts." and no mapping screen.
- **Import**: a row with only an email (in the Email column, the Name column, or alone on its row) is in "N people have
  only an email. Use the email as their name, or set them aside?", never "the amount … is not a number".
- **Import**: a soft-credit row whose gift is already in Steward is attached to it; one with no gift says "No gift in
  Steward matches this soft credit: $700 on Mar 9, 2026, credited to …" in the set-aside list.
- **Import**: "N gifts have changed since your last import" now includes a gift ID whose import was undone ("This gift ID
  (ST-001) came in on Nov 30 at $250 and that import was undone; the file now says $999").
- **The import receipt** (the end of Import, and Settings → Imports → a run): a line above the dollars, "File total $490 ·
  total row $245 not counted · 1 email-only row with no amount".
- **Undo** of an import: it now also takes away soft credits the file put on gifts that were already here.

**Changed by FIX-144:** only a note that says the donor died, or a row that names the person it marks, is on the deceased question (`docs/fleet/FIX-144.md`).

**Clicks to try for the next three nights** (all **need a write: org_stagewalk only**):
1. Import a CSV `Name,Email,Amount,Date,Notes` with one row noting "passed away in 2024" and one "do not contact". The
   preview shows two questions, each with "Mark them …" filled as Steward's suggestion. Click Import without touching
   them. Open each person: the first shows Deceased (no "Email them"), the second Do not contact. Off the path: import the
   same shape again with "Leave them as they are" chosen on both; neither person is flagged.
2. Import `Name,Email,Amount,Date,Gift ID` with one $500 gift on Mar 3 from an organization. Then import a second file
   with one row `Someone New,…,500,<same date>,Soft Credit` in a Type column. Nothing is set aside; the person's profile
   shows a $500 soft credit and Lifetime $0. Off the path: a third file with a soft credit for $700 on a day with no gift
   says "No gift in Steward matches this soft credit…", and that person is not created. Undo the second import: the soft
   credit is gone, the organization's $500 gift stays.
3. Import a file with gift ID ST-001 at $250, Undo it, then preview the same ID at $999: "This gift ID (ST-001) came in on
   … at $250 and that import was undone; the file now says $999", set aside by default. Off the path: import the
   original $250 file again after the undo; it lands with nothing set aside.
4. Drop a .txt file of plain sentences on Import: one sentence, no mapping screen, no Import button that works.
5. Import a file with a Total row and a row holding only an email: the receipt's line names the file total, the total row
   and the email-only row. Settings → Imports → that run says the same line.

**What could have broken nearby:**
- Every other Import question (unreadable dates, email-only, changed gifts, unknown funds, deposits) shares the same panel.
- The workbook import (WorkbookImport) still has its own "Mark them as the notes say" box; it was not changed.
- Data health's duplicates and the Donors list counts after an import (a soft-credit-only person is no longer created).
- Import Undo (it now marks gift IDs undone before removing gifts) and Settings → Imports' receipt footing.
- Any send to an imported person: campaigns, journeys, thank-yous (the one gate reads the flags).
