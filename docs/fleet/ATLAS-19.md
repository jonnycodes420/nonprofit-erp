# ATLAS-19 · For the fleet

**Surfaces changed:** the Atlas panel's answers to: top-N rankings and lifetime thresholds when one person is filed as
several records ("filed as N records, see Data Health"); year-end ("Brief me on year-end", "How's year-end going?");
a period total with "so far" and "how many gifts" in the same question; any question Atlas sends to the model that
adds up gifts (the closest-figure line); new wordings: "donors over a grand", "our five biggest supporters", "top five
givers", "people who gave over 1k".

**Clicks to try for the next three nights** (walker in org_stagewalk unless marked):
1. **(Read only.)** Open Atlas, ask "Who are our top 5 donors?" and "Our five biggest supporters". Right: five
   different people, the Donors page sorted by Lifetime; Ledger Recheck One appears once, "(…, filed as 4 records,
   see Data Health)"; Brackenridge Lantern Trust is in the five. Open list: five rows, no name twice.
2. **(Read only.)** "Which donors gave more than $1,000 in their lifetime?" and "Donors over a grand". Right: "14
   records have lifetime giving over $1,000 … They are 8 people" (the records figure is the Donors page's Lifetime
   filter; the people figure takes off the records Data Health calls the same person), each name once, never
   "counted once each" while a name is doubled. **Off the path:** merge two of the Ledger Recheck One records in Data
   Health, ask again: one fewer record; **Undo** the merge in Data Health: back as it was.
3. **(Read only.)** "Brief me on year-end" and "How's year-end going?". Right: "Year-end so far: $X given since Nov 1,
   every fund, the Year-end card …", $X the Year-end card on Home and the Dashboard, and last year by this date the
   card's. "How close are we to the year-end goal?" is still the goal reader's answer.
4. **(Read only.)** "How much have we raised in December 2026 so far, and how many gifts have we received?", "How much
   have we raised this month so far, and how many gifts?" and "How much have we raised since Dec 1, and how many gifts
   did we get?". Right: one line, "You raised $X in … in N gifts", $X and N the Reports figure for those days.
5. **(Read only, AI on.)** A question that adds up gifts in a way no screen does, e.g. "How much came in by cheque
   from the general fund lately?". Right: "I can't add that up the way your screens do, so I won't guess. Here's the
   closest figure I can stand behind: …", a figure that matches Reports or Finance, never a new number.
6. **Officer (needs the officer sign-in).** Items 1 to 4 as the officer: the same figures.

**What could have broken nearby:** "Who is our biggest donor?" (biggestDonor.js, read first), rankings with a period
("top 5 donors this fiscal year"), any Atlas month or fiscal-year total (orgTotal.js), briefings ("Brief me on our
fundraising"), year-end goal questions, Data Health's duplicate list (read, never changed), Ask's own answers on the
Ask page (unchanged; only what Atlas states from them is guarded).

**Fleet IDs:** W-1206-Atlas-07 (top 5 duplicate slots), W-1206-Atlas-08 ("counted once each"), W-1206-Atlas-09
(year-end), W-1206-Atlas-10 (December so far and gift count).
