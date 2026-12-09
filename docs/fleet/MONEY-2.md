# MONEY-2 · For the fleet

**Surfaces changed:** Finance → Post to the books → Recent postings (an undone posting reads "Undone <date>" with no
button; Post with nothing waiting says so and posts nothing). Recent changes (a posting's row reads the same). Settings
→ Audit log (giving-page, webhook and worker gifts have a row by "Stripe"/the system; the filter list has no 'ye',
'at', 'no' and one "ledger post"). Acknowledgments' "Drafts to review" queue and the profile's thank-you step (net
amount after refunds; a line under a changed draft). Fundraising → Campaigns & pages → Giving pages & forms → Raised
through this page (opens its rows). Import a spreadsheet with a Pledges sheet (the file's due dates; pledge_total).
A person's Asks & pipeline card ("First gift received" only at exactly one gift). A person's Giving tab (a Stripe
refund says "Refunded through Stripe on <date>" with no Undo). The Next step line (the gift's real source; never due
before the gift).

**Clicks to try for the next three nights (org_stagewalk only):**
1. **(Read only.)** Finance → Recent postings: "1,000 gifts, $5,000" and "2 gifts, $55.55" read "Undone <date>" with
   no Undo button. Recent changes (Atlas → Recent changes): the same words, no Undo.
2. **(Needs a write.)** Import a two-gift CSV → Finance → Post to the books → Post. Imports → that import → Undo.
   Finance: the posting reads "Undone <today>", no button. Off the path: before the page refreshes, press the old Undo
   in a second tab: refused, "That posting was already undone on <date>. Nothing changed."
3. **(Needs a write.)** A giving page → give $10 by card → in the profile record a $4 refund through Stripe. Drafts to
   review: the draft says $6 and "Changed after a refund: $4 of the $10 gift…". The profile's Giving tab: "Refunded
   through Stripe on <date>…record a new gift", no Undo refund button. Settings → Audit log: the $10 gift has a row.
4. **(Needs a write.)** Off the path: a $50 cash gift → open its draft → change a word and save → refund $20 (cash):
   the draft keeps her words and is marked "Amount changed since you wrote this". Undo refund: the mark goes, $50.
5. **(Read only.)** Fundraising → Giving pages & forms → click a page's Raised amount: rows, a total that matches, a CSV.
6. **(Needs a write.)** Add a gift dated next month to a new person: their thank-you is due two days after that date,
   never this week. Add a Cash gift to someone a card gift thanked: the Next step says Cash.
7. **(Needs a write.)** Import a Pledges sheet with Due Date 2027-03-31 and a row Amount $0, pledge_total 1200: due
   Mar 31, 2027 (not Dec 31), and a $1,200 pledge.

**What could have broken nearby:** Recent changes' other rows (imports, merges, skipped thanks). Undo of an import
that had a posting (the posting stamps itself; the import's Undo must still finish). Any figure drawer with params
(fund, campaign, appeal: only the page's param was renamed). Reports → By giving page (its drill now sends `gpage`).
Receipt reissue after a refund (sentence now has a second clause). The Thread's thank rows and Home's Thanks tile
(net amounts). Pledge imports that gave no date (still due Dec 31 of the event's year, FIX-58). Capture's confirm
(the call-to-thank step's date).

**Needs a write (org_stagewalk):** clicks 2, 3, 4, 6, 7.
