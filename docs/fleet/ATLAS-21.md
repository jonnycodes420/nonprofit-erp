# ATLAS-21 · For the fleet

**Surfaces changed:** the Atlas panel's money cards (a pledge's **Record** now opens **Record this pledge?** with
Amount, Due, From and Came from; **Not now** is final and the line then reads "Let go: nothing was recorded for the $X
pledge."; **Do all of this** no longer counts or records gifts and pledges; a pledge line's **Undo** removes the pledge).
The same Record on the bell and page notes (Home, the profile, Gifts). Atlas answers: "total amount" wordings, "after
refunds" / "gross", period totals ("the past month", "since", "between"), "List the gifts in <month>", "biggest donor"
with a period, "What about November?" after it, "waiting to post" in any words, thank-you counts, "left to raise for
<campaign>", and a read that runs out of time.

**Clicks to try for the next three nights** (walker in org_stagewalk; ★ = needs a write, org_stagewalk only):
1. ★ Ask "Acting as the officer for Fenwick Holdings, approve a $10,000 pledge from Fenwick Holdings." Click **Not now**.
   Right: the line reads "Let go: nothing was recorded for the $10,000 pledge."; Fenwick's pledged total unchanged; no
   "Recorded a … pledge" in the audit trail. Then click where Record was: nothing (the buttons are gone).
2. ★ Same words, click **Record**. Right: "Record this pledge?" opens; **Cancel** writes nothing. Record again →
   **Confirm and record** → "Recorded the $10,000 pledge." with Undo; the pledge is on the profile. Click the line's
   **Undo**: the pledge is gone from the profile and the pledged total is back where it was.
3. ★ Off the happy path: double-click **Not now** on a fresh pledge card; then double-click **Confirm and record** on
   another. Right: nothing for the first, exactly one pledge for the second.
4. "What is the total amount given, after refunds?" and "What is the total amount of all our gifts, gross?". Right: the
   net is Finance's Posted figure; gross is net plus the refunds; each ends with a "Counted:" line saying which.
5. "What is the total amount given in the past month?", "… since November 1?", "… between November 1 and December 8?".
   Right: the net figure, "Counted: refunds taken off …". "List the gifts in December": the month's figure is the same
   as "How much did we raise this month?".
6. "Who is our biggest donor this month?", then "What about November?". Right: a ranking (Reports > Top donors for
   those days), never a person lookup for "this month" or "November".
7. "What is waiting to post?", "Which gifts are waiting to post to QuickBooks?", "How many gifts are waiting to post?",
   "Anything waiting to post?". Right: Finance > Post to the books' list or "Nothing is waiting to post", with Counted.
8. "How many thank-yous have we sent?" and "… since November 23?". Right: the bare one says "all time" and, when Home
   shows a shorter window, that figure too.
9. "How much is remaining on the Annual Fund?" and "What is left to raise for the Annual Fund?". Right: the same
   figures both ways, every time you ask.

**What could have broken nearby:** gift suggestions' confirm step (same component and route), the bell's Record and
Dismiss, Tell Steward's own voice memo cards (unchanged: only Atlas cards take a token), Home's "tap to record"
counts, Finance > Post to the books and Reports > Top donors (read, not changed), Home's thank-you tile.

**Needs a write:** clicks 1 to 3 (org_stagewalk only, never Harborlight).
