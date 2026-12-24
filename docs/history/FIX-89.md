# FIX-89 · Nothing Steward says is untrue (2026-12-24)

**Why.** The fleet's morning report of 24 Dec, walked on 62d68818. Six places said something the record didn't.

1. **The Call List.** The page sent the model everybody with their notes, gave it an amount with no date and "1d since
   contact" beside it, and printed what came back. Steward picks the people, the order and the facts now
   (`server/insights/callList.js`): the deck's moves, valued by `fiveStake.js` and ordered by `atStake.byStake`, as Home's five.
   Home draws its five by the deck's quick guess and only then values them, so somebody lapsed can sit high on the Call
   List and not be in the five: the list doesn't claim Home's order. Found on the walk, left for its own brief. A model may add one
   sentence a row and may put no figure, date or name of its own in it: a sentence with one is dropped, not corrected. Five
   other places printed a model's text unchecked; they go through `checkedProse` (`shared/suggestionGuard.js`). One of them
   told the model every organization is in New York City.
2. **A connection.** The card read gift rows on file, so removing the donor made it say nothing had ever moved. It reads
   `server/connections/everMoved.js`: gifts, payouts, unrecorded charges and removed charges, and a mark kept on the
   organization (`orgs.connections_moved`) when the Trash is emptied, because after that no row is left. A Stripe payout
   and a register sale set the same mark as they are written, so Core reads no table of Money's.
3. **One day.** An instant was cut at UTC midnight in 30-odd places. They read the org's day (`orgTime.js`: `orgDayOf`,
   `orgDayTextSql`, `chosenDayInstant`). `/status` is Eastern, as its clock says. The gift read as Mar 14 in Search and
   Atlas could not be reproduced: every row says Mar 15, and so did both when asked. A check holds them to the row's day.
4. **A date in words.** The column was only a date column if some cell in it parsed, so a file whose only date was "next
   Friday" had no date column and the gift landed undated in silence.
5. **Home's five.** The thank-you move was made only for people another move would have asked, so somebody waiting for
   thanks with nothing else due had no move and was in no count. They have one now, and `fiveAccount.js` names who is left.
6. **Canceled plans.** Three rules: the page listed a Trash person's canceled plan, *Change this month* left it out in
   silence, `recurring.csv` dropped it. One rule, `recurringPlans.LISTED`. The month's money still leaves it out
   (HONEST-10) and says how many.

**Chosen.** A gift removed from a plan stays in what the plan charged, because the card was charged, and stays out of every
giving total. A do-not-call person is left off the Call List and counted in its sentence, not listed without a number.

**After the merge.** FIX-90 landed 22 minutes earlier, and the two together put two suites red on main. The page editor was
0.2 KB over its download limit: `askProse` has its own file, and the "Preview as" menu loads when it is opened. FIX-90's
screen-against-reload check (`stale2` §P) read a person's page before and after a background job filled in their scores, so
two right pages differed. It waits for the server's queue, then holds the page to the same 4 seconds. Proven with changes the
page was never told of: all 18 steps fail, each for its own reason.

The fix for main then met a third fault, and this one was in the product: a double click on "Log shift" could ask "Is this
another shift?" about the shift she had just logged, because the entry's own key was read before the shifts it matched.
One statement reads both now (`server/volunteers/sameShift.js`, `tests/fleet/W-1223-Volunteers-16.test.js`).
