# FIX-64 · what a director reads matches what happened: no stale heading, no double count, no "Connected" that isn't

**Why.** The fleet's walk of 17 December, six findings. In five the data was right and the words were not. One was real data.

1. **The last screen stood under the next one's name.** Dashboards kept one answer in state with no note of whose it was, so the
   heading changed and the numbers didn't. The answer now carries its dashboard's key and is drawn only under it. The meetings
   table was drawn under every report; it is its own item now. Settings' two underlines were a fade on every tab's shadow.
2. **The same row twice was two gifts.** `dropRepeats` (person, day, amount) runs in the browser, before anything is judged. "One
   gift on file" was said of anyone with one giving day.
3. **Square's Connect left Steward without a word.** `SquareFirst.jsx`, for both places Connect is drawn.
4. **Xero was drawn three times.** Its tile, its connection card and its sync panel each said the count, and only one was read
   again after Save, so they disagreed. One card now holds it all. Save compares the mapping with the saved one, not "was touched".
5. **98, 88 and 87.** Three windows: every gift, every gift but today's, and gifts since the organization started. Only Home
   counted them all. `shared/numbers/thankWindow.js` holds the words; the window is `stewardStart`. LYBUNT's phantom last gifts
   were not a report bug first: an undo had stopped half way. A pledge kept by an imported gift points at it, the database refused
   the delete, and 2,299 people kept a stored last gift whose gift was gone. The undo now lets the pledge go, and LYBUNT reads
   `lastGift.js`, as the profile does.
6. **"Connected. Nothing has been sent."** The sentence came from a sign-in, the pill from what moved. One sentence now, from what moved.

**Learned.** A delete that another table can point at needs every pointer named. The product map refused the import code naming
`pledges`, so each product registers what it holds (`server/core/giftsGone.js`), as a merge does.

**Learned.** A suite run by hand against a dev server has no vendor stand-ins. `SHARD_SELF=1` with a client built for port 6510 is
the way to run one browser suite.
