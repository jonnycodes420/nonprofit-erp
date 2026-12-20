FIX-71-F1 · Search an exact email, part of an email, "2686", "$2,686.00" and "Fenw": each finds the person or the gift. Trash search finds a trashed name.
FIX-71-F2 · Delete a saved report, dismiss a Data health suggestion, edit a gift's amount, delete a gift: every count and list updates with no reload.
FIX-71-F3 · Import 100,000 rows and undo it: Home's card shows progress both times, the bell says it finished, the Donors list stays usable, the undo takes under 10 minutes.
FIX-71-F4 · Import a sheet with a Total row: it is set aside and named; the workbook line matches the headline.
FIX-71-F5 · The verification sheet's Not explained is at most the difference, and the lines foot.
FIX-71-F6 · Change a donor's phone: History shows who, when, the old number and the new one.

# FIX-71 · For the fleet

**The rule, said once:** a director finds anyone by what she has in hand, sees every change the moment she makes it, and always
knows when a big job is running.

**How to reach each one on staging. F2, F3, F4 and F6 write: org_stagewalk only, never Harborlight.**
- F1: the box at the top of every page. Whole dollars ("2686") find any cents; "$2,686.00" finds that amount only. Off the happy
  path: a second email, a mobile number, a last name first. Settings > Trash > search: the words in any order, accents or not.
- F2: Reports > Build a report, save it, open it, Delete: the list on the left. Donors > Data health > Dismiss: the big number,
  the tabs and the row. A donor > Giving > Edit on a gift: Lifetime, Last gift, By year, Total, the fund share and the thank-you
  on the right. Delete on the same gift.
- F3: Donors > Import & tools, a file over 10,000 rows. Home: the card stands above This week's five, with a bar, how far it is
  and about how long is left. Read the estimate twice: it says nothing until enough is done to say it honestly. Open Donors and
  a report while it runs: the file's gifts land together at the end, so until then a report still holds what was there before. Then Settings > Imports > the file > Undo this import:
  the box says how long it takes. When it ends the card says what went, and so does the bell.
- F4: a sheet whose last row is "Total", or that has no name and adds up the column above it. A person called Total Wine or Grace
  Totalman is still a person. The check page says "1 gift and 2 pledges" in both places.
- F5: Settings > Imports > Verification sheets. Add a report whose total is smaller than the files hold: the line says which file
  can't be right, and Sign is off with the reason.
- F6: a donor > Files > History. Also edit an address and a tag. Erase a made-up person: no old value is left anywhere.

**The three shapes** (measured on a local copy; staging's database is further away)

| | Harborlight-sized (4,600 donors) | Pantry (40 donors) | $3M (30,000 donors) |
|---|---|---|---|
| Search | under 0.15 s | under 0.04 s; whole dollars find the $162.50 gifts | 0.4 to 0.9 s, measured with 134,000 more people in the Trash and two test suites running (the person read alone took 0.9 s before with neither, and on a busy server ran out of time and said "No matches") |
| Trash | found by name in any order | an empty trash says so | 0.2 s to open with 134,000 people in it, 0.4 s to search (it took 8 s with 2,300, and a list of 200 ran out of time) |
| Stale screens | the rule is the same for every org: Data health went 575 to 574, a gift edit and a gift delete moved every figure, no reload | the same | the same |
| Big jobs | a card only over 10,000 rows | its files are far under it, so Home never changes | 100,000 rows: import 2 minutes, undo 23 seconds; the Donors list answered throughout, typically 0.3 s, worst about 3 to 6 s |
| A richer file's undo (tags, phones, households, pledges) | 9,311 trips to the database became 132 | | |
| Total rows | 18 made-up shapes, all read right; the rule looks at the sheet, not the org | | |
| Verification sheet | one sum, the same for every org | | |
| History | 16 to 22 ms | 16 to 22 ms | 191 ms |

**What could have broken nearby:** undoing an import (who goes to the Trash, pledges it paid, what a file changed on people
already there), merging two people and its Undo, erasing a person, importing donors from a busy file, the year a stored report
was made, Money > Thank-yous (its code moved to its own file), and Home's first load.

## The staging walk, 20 Dec (org_stagewalk, and Harborlight read only)

- F1 PASS after one fix: an exact email, part of one, "Fenw", "2686" and "2,686" found the person or the gift. "$2,686.00" did
  not find a gift of $2,686.20; ".00" now reads as whole dollars. A trashed name typed backwards is found.
- F2 PASS: four changes, no reload.
- F3 PASS on time: 100,000 rows in 5 minutes, undone in 40 seconds (it was about 72 minutes). Donors answered in half a second
  in the middle of it, 4.6 seconds at worst. Three things were wrong and are fixed: Undo kept 200 people because Steward's own
  move to Lapsed counted as activity; its sentence named the same people twice; and Home's card stopped asking after one failed
  read. Look again: after an undo nobody touched, no person of the file is left.
- F4 PASS. F5 PASS: 42 lines foot, the wrong line is named, Sign is refused. F6 PASS.
- The night's release did not let the merge out: `staging-release.js` could not read a comparison over 1 MB and took that for
  "already on staging". It now reads it, and a comparison it can't read stops the run.
