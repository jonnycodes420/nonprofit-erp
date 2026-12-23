# FIX-87 · When Steward says it's deleted, it's deleted, everywhere (2026-12-23)

**Why.** The fleet's night of 22 to 23 Dec deleted a planned gift twice, was told it was gone twice, and found it there after a
reload. The same night most counts kept their old number after a removal and followed an addition.

1. **A planned gift.** The timeline's menu deleted the line ABOUT the gift. The line and its record are one thing now
   (`server/donors/ownLine.js`; Programs registers what it knows in `server/majorGifts/plannedLine.js`): either Delete takes both,
   one Undo returns both. A line about something kept elsewhere says "Remove this line" (`shared/timelineEcho.js`). Two buttons
   (an impact figure, a file) swallowed a failed delete and looked as if it had worked; they say so now.
2. **Stale counts, one cause.** A re-read was parked while the browser called the tab hidden, and that included the re-read owed to
   the tab's own click. The fleet's browser reports itself hidden, and so does a second window behind another. `lib/changes.js` now
   marks a change as this tab's own and re-reads at once; a change made elsewhere still waits. The census
   (`tests/lib/removals.js`, in stale2 §D) reads every removing route off the live router: 214, each naming a table a screen hears
   or saying why it moves no figure.
3. **Names.** `personMatch.js` takes the marks (apostrophes straight and curly, hyphens, periods) and accents off both sides. The
   plain rule stays the cheap first pass, so an accent-free row costs no letter-by-letter fold.
4. **Merge.** The merge already kept the other email (`email2`); the open profile was showing its first answer (item 2). It is
   labelled, says it is never mailed, and one press makes it the main one. An address that bounced can't be made the main one.
5. **A canceled plan** says what it charged when the gift was removed since (`shared/numbers/removedCharges.js`, read from the
   delete's own `write_effects` row), beside a total that still doesn't count it. Every cancel closes the plan's system welcome task.
6. **Counted twice, or not seen.** The same shift asks first (`server/volunteers/sameShift.js`). A soft credit has its own tile and
   its own line on the credited person's profile.

**What didn't reproduce.** The Back button losing a new donor form: it asks, on every path tried. See docs/fleet/FIX-87.md.

**Traps.** Products talk through registries loaded by `server/boot/signalReaders.js`; a Core file that imports a product's module
fails arch-check. `civilDay()` takes milliseconds, `dayOffset(n)` takes days.
