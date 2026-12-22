# FIX-81 · Steward asks before it assumes

**Why.** The fleet's walks of 21 Dec 2026 found six confident sentences that weren't true. Each was reproduced on main
(bff8e940d) before it was changed.

1. **A typed gift that looks like one on file.** FIX-75's exact copy also compared the payment method, so $250 typed once as
   Check and once as Cash (or with the box left alone) saved with no question. The match is now person, amount and day, as
   the import's is (`server/imports/knownGifts.js`). Every door already asked through `giftAsks.js`, so one change covers all.
2. **Thank before asking.** `mayAsk.js` held the ask, but `routes/profileStatus.js` let an open next step ("Check in on the
   ask", the default after logging an ask) be the next move whatever was owed. `nextMove.js` `stepLeads` now decides. The
   rail's "After the thank-you" read as if one had happened; it says "After you thank them".
3. **An ask that fits.** The $1,200 was the gift's first amount: $900 of it had been refunded. `ask.js` and the Insights read
   now take what is left. The "$5 capacity" was the Wealth Score suggestion, "Steward suggests 5: gave $2,500,207": a score
   read as dollars. It says "a score of 5 out of 5" and what that means. Screening capacity below the largest gift is dropped.
4. **The largest donor.** `biggestDonor.js` read the words only as a question. `topDonorDraft.js` hands the same person to
   the usual draft, about their newest gift still to thank.
5. **The morning email.** THREAD-4 had already replaced the "130 waiting on you" subject and the Next steps list, so those
   two did not reproduce. The double count behind them did: a due step was added on top of its own task (3 said, 2 in Tasks).
6. **The books.** Both waiting lists checked only that a person was not in the trash. An erased person's gift stayed, and a
   sync on main sent it, to QuickBooks and to Xero. Trashed people were already left out.

**Left alone.** Nothing already sent changes: a voided entry and a refund of a sent gift still show and still go.

**Test.** `tests/books-waiting.test.js` (new). Extended: duplicate-gift, insights (§TF8), agent5-atlas (§12), flows7-truth
(§5), wealth1 (§5). Each new check was seen red on main's code.
