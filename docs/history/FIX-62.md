# FIX-62 · every suite in the battery passes on its first run, and the quarantine list holds nothing that gates on Dec 21

**Why.** Seventeen suites passed only on a retry now and then, and sat in `tests/quarantine.json` until Dec 21. Six of
them check money or donor data. A suite that fails one time in fifty is either a bad test or a real fault that shows one
time in fifty, and nobody had read which.

**What they were.** Seven were real faults in Steward. Nine were tests that looked too early or counted the wrong thing.
One file had been retired. Each cause was planted, seen red with CI's own failure line, and fixed.

## Real faults

1. **A lock kept by accident (race1).** `lockAdvisory` asks with a short timeout. When the holder lets go in the same
   moment the timeout fires, Postgres grants the lock and still reports a timeout, so the connection went back to the pool
   holding it. Everyone after waited a minute and got an error. A try that did not win now gives back every lock it has.
2. **A gift saved with an error (race1).** Adding up a person's giving locked their row `FOR UPDATE`, which also fights
   the lock every new gift, task or timeline line takes on them. Two at once deadlocked: the gift was saved, the person saw
   an error, and its ledger row, timeline line and pledge match were skipped. It now takes `FOR NO KEY UPDATE`, the lock the
   update itself needs. In the code since Dec 8. `scripts/ops/fix62-half-saved-gifts.js` lists any such gifts.
3. **An erased name written back (trust2).** Erasing deletes the stored Insights and Home answers, but one being worked
   out at that moment had already read the name, and stored it after. A stored answer now says what it could see, and one
   that could not see the last erasure is never stored (`server/erasure/storedAnswers.js`).
4. **An old answer handed out as today's (asks2).** When a stored Insights answer was tidied away between two reads, the
   server used its own older copy. It now builds a new one.
5. **The record count timed out (pricing2).** On a large org Postgres could choose to read the org's gifts once per
   person. The plan no longer allows that.
   Behind it was a second fault: an index built in the background that met its one-second lock timeout was left half
   built, and the retry's `IF NOT EXISTS` took the broken one for done. `gifts_person_money` was broken this way on 6 of
   8 new databases until the next boot. The three builders share `server/db/concurrentIndex.js` now.
6. **A ticked step and the move it caused were two turns (undo1).** Anything that advanced the journey between them left
   step one done, step two open, and the untick refused. Both halves are one turn for the person now
   (`planEffects.oneMove`).
7. **An import said "done" too early (ledger2, fix55).** Her column answers, and the step that works out totals, Lapsing
   and On track, were written after. A restart in between lost them. They are written first now.

## Tests that looked too early or counted too much

- **fix41, mopup2, parity3, profile1:** read the audit row before it was written. It is written as the response finishes.
- **flows8:** looked for a loading state after it had gone. It now holds the read and looks while it is held.
- **flows2:** left the page 0.8 s after pressing Save, which cut the save off on a slow machine.
- **profile1:** closed a window while its own interceptor was still fetching. Nobody caught the error, so Node ended the
  suite with no summary line.
- **fleet (W-1204-Session-S4):** read the sentence before it was drawn.
- **sends2:** counted any email to anybody. It now counts its own.
- **sales3-keep:** looked for "777" anywhere, and random ids contain it.
- **ci-speed1-affected:** already fixed by SQUARE-1 (#766); its line was never removed.
- **home6-layout:** the file was retired by HOME-7 (#574).

**Found, not fixed here.**
- `shared/numbers/recordsGap.js` has the same weakness as item 5.
- What follows a gift inside `recordGift` is still several writes. If one fails, a retry with the same key answers
  "already recorded" and does not finish the rest. Moving them onto the queue, as the thank-you already is, would close it.
- Recent changes can be missing a change made in the last few milliseconds.
