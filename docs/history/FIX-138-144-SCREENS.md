# FIX-138 items 4 and 5, and FIX-144 item 3 · The import screens Jonathan approved (2026-12-29)

**Why.** FIX-138 made the end of a workbook import count right and FIX-144 stopped the wrong person being marked deceased, but the
screens still spoke in the old words. A gift already here read "shown 1 · written 0", a deceased row on another name read "Not
finished", and a row that mentioned a death and marked nobody showed only on a timeline, after the import. Pictures approved as
drawn on 28 Dec 2026.

1. **The end of a workbook import.** `workbookEnd` (`shared/workbookReceipt.js`) is every word and number on it; the screen only draws.
   A line that doesn't add up is `differs`, and that alone says "Not finished". A line with something left to do has no check mark.
2. **A recent gift that fails.** The job's error now carries the donor's id and the amount, never the name: the progress answer reads
   the name as it is now, so an erased person isn't kept in a job.
3. **The box.** `deathsHeld` (`server/imports/personMarks.js`) lists the same rows the timeline gets a line for. The line about notes
   that mention mail stops counting notes about a death.
4. **Undo's sentence.** "The marks it put on 5 people who were already here are off."
5. **A false alarm.** Every notes import said "Rows do not reconcile: 1 in the file, 0 gifts created", because the footing only knew
   gifts. Volunteer files did the same. Each now foots in its own rows, and still warns when something wasn't saved.

**Found on the way.** A notes import's set-aside count was wrong: a row that couldn't be read and matched nobody counted twice, and a
person she chose to add was taken off twice. New runs count each row once. For older runs the plan's own counts say the fewest and
the most it can be, and the receipt warns only when the rows can't fit between the two. What was saved is read back, not assumed.

**Chosen.** "Nothing new to add" is said only when nothing was added, waiting, refused, or different. It speaks of donors and gifts; a detail
filled in on somebody already here isn't counted by this screen.

**Proven.** The new checks go red on the code before this change, and eight planted faults each turned one red: a failed gift still
counted, a check mark on a waiting line, somebody already marked listed in the box, death notes counted as mail notes, the old set-aside
count, a footing that always balances, Undo without its sentence, and an error without its donor.
