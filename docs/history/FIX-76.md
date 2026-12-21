# FIX-76 · Open it before you post it, one last activity, the same twin rule everywhere

**Why.** Jarvis's fleet report for the night of 20 to 21 Dec 2026: the fails still standing on 52fc2fc2 after FIX-74 and FIX-75.
Each item was reproduced first: items 1, 2 and 6 on staging as the walker, and items 3, 4 and 5 locally on main's code, by the same
route staging serves.

1. **A deposit opens to its gifts.** Waiting to post listed a deposit's date, count and total, and clicking anywhere on the row ticked
   it, while the page says to post only what you've checked against the bank. There was no read of a group's gifts. Now
   `GET /finance/ledger-post/gifts?key=` reads them through the same `waitingGifts` the row is counted from (donor, date, method,
   fund, amount), and the row says whether they foot to its cents. Clicking the row opens it. The checkbox is its own target.
2. **One last activity on a card.** Stripe's flow sentence counted days from the newest gift's own *date*, five days back for a gift
   taken that morning, while its "taken" line read the day it came in. Both now read `cameDay`. "Usually about…" is said only when
   the silence is longer than the usual gap. QuickBooks had no waiting lines because they were drawn only for a connected card.
   Both books cards now draw them from one function (`booksLines`), set up or not, with Connect as the step. The Home mail line
   under the Connections card read as that card's action ("Choose what's automatic", to Automatic email). The card now has its own
   "Open Connections", and the mail line is labelled for what it is.
3. **Identical rows.** In one file, two no-ID $30 rows landed as $60 with nothing said. Across files, the preview counted a row the
   commit then skipped: `knownGifts.js` marked it `alreadyHere` but left it in `counts.gifts`. Now identical rows in one file are a
   question (each a gift, suggested; or one), and a row already here leaves the count and is named on the button.
4. **A soft-credit-only row.** A "Credit Type: Soft" row, or one headed "Soft Credit Amount", was read as a gift because the reader
   only knew "Type" and "Soft Credit Name". It now knows those headers and the hard gift's ID or donor ("Original Gift ID",
   "Hard Credit Donor"), and a date-and-amount match is narrowed to that donor's gifts, so two $250 gifts on one day no longer tie.
5. **Peer-to-peer admin and Settings.** The admin read carried no page state, so a Draft showed its public address and Copy link,
   which led to "Not live yet". It now carries `pageCards.stateOf`, the rule Settings uses. Taken-down teams leave the active list,
   and the two "More" buttons on every team and fundraiser row are one.
6. **Which waiting.** With AI on, Atlas asked the agent first, and the agent's tools had only the thank-you queue, so it answered
   "how many thank-you drafts are waiting" with 269 gifts. The question is now read in code before the agent (`firstReaders`).
   Bare "Waiting" and "Nothing is waiting" on screens now say what for.

**Three shapes.** The deposit read is one group's gifts at a time, whatever the org's size. The identical-rows check is one pass
over the file's rows (a 30,000-donor file is one map). The books lines are the same function for a tiny org with nothing connected
(not set up, with what waits) and a $3M org with both books.

**Not done here.** A file with "Soft Credit Name" columns and a Donor column whose gift is already in Steward still adds a second
gift with the credit on it. That is the duplicate-gift question, not this brief's.
