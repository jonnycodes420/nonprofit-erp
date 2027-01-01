# MAIN-FIX-ONE-THANK-YOU-A-DAY

One person's gifts on one day make one thank-you draft (ONE-MOVE-1). Two ways around it, both on main.

- **Two gifts saved at the same moment got a draft each.** `queueThankYouDraft` reads the person's open draft
  for the day and then writes one, and an organization has two job places. Found by `fix86-deposit-on-file`
  on PR 1202, "thanks 6, not 5": one bank slip, two gifts from one person. Whoever writes
  a draft now looks once more, and if another of that day is there, joins it, under the person's lock (`oneForTheDay` in
  `server/outreach/draftGifts.js`). Their own goes in the statement that joins (`join`), so if the other was sent or moved
  meanwhile, they keep it, and a job stopped halfway mends itself when it is tried again. Two gifts joining one draft at the same moment
  each wrote a list without the other, so a gift could be left out of every letter: the letter is now written only
  if it still covers and says what was read, so a gift corrected at that moment isn't named by its old amount either. A lock around the whole step was tried first: it took confirming a check
  from 50 statements to 54, and 50 is the limit. This way is 50: one more look, and the organization read with the person.
- **Editing one of two gifts wrote the saved letter for that gift alone.** The Thank-yous list restates a letter
  from its gifts as it is shown, so it read right there; the approval list and Home's line for a new gift show the
  saved words. And an edit to the gift the draft wasn't kept on left the old amount in the saved words. A letter
  written again now names every gift it covers that still waits for thanks. Found by running `real-shaped` with
  the clock on January 1, 2027.

The letter for a finished pledge (FIX-270) stays out of all of this: no gift joins it, and editing another gift it covers leaves its words.

Checked in `tests/lib/oneMoveChecks.js` (§OM3, run by `insights`), with the save of a draft held two seconds: the first four
failed on main, and each of the three added after the review fails with its guard taken out.
