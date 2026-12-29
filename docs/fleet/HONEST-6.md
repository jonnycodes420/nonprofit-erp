# HONEST-6 · For the fleet

**Surfaces changed:** the public site (/about's "Honest by default", the FAQ on seats, Drift and Major gifts feature pages,
the glossary's journeys, the free tools hub, /agent's proof line, the /dpa search line); /status (heading and each
service's line); Home (Thank-yous tab, the Thank-yous rail card, the Major gifts card's "said yes" line); Fundraising →
Acknowledgments (the drafts heading, the line under it, the "N of the M gifts … arrived more than N days ago" sentence);
Reports → Board pack (Gifts and Volunteer hours definitions); Finance → Month close (receipts, the ledger and the
bookkeeper's file lines); Volunteers (the title sentence's hours); Insights → any card listing two records with one name
(Lapsing donors on Harborlight); the Atlas notes on Fundraising and the bell; Settings → Connections (the summary line);
Major Gifts → Pipeline (Closed this FY); a person's profile (the right rail's Next step for a thank-you); Atlas and Tell
Steward reading a month and day with no year; any form in a dialog (Back after typing).

**Clicks to try for the next three nights:**
1. **(Read only.)** Open /status. The heading says "Everything is working" only when every service was checked and working
   on all 90 days; otherwise "Working now · no checks were stored <dates>", with a line under it naming the stretch and
   any service that has nothing to measure. Each card says its own unchecked stretch. The Stripe gift sync line says
   whether online gifts are coming through (FIX-176 replaced "Last real gift read").
2. **(Read only.)** Open /about → "What we believe": no "Prices on the website". /faq: no seat count.
3. **(Read only.)** Home: the Thank-yous tab reads "Thank-yous · N drafts ready"; the rail card beside it reads "M gifts
   waiting for a thank-you". On Harborlight, N and M may differ; both say what they count.
4. **(Needs a write: org_stagewalk.)** Fundraising → Acknowledgments. Note the sentence "X of the Y gifts waiting … arrived
   more than 7 days ago" and the heading "Thank-yous waiting to send · N drafts". Open a draft for a gift from the last
   week → I sent it: N drops by one and, if that gift was older than 7 days, X and Y drop too, with no reload. Press Undo:
   all three are back. Second, off the happy path: press Undo twice quickly; nothing goes negative.
5. **(Read only.)** The line under the drafts heading: when fewer drafts cover more gifts it says "each is in one of the
   N drafts listed, since a draft thanks a person for every gift they gave that day", never "each has a draft ready".
6. **(Read only.)** Reports → Board pack for November, then Finance → Month close for November. Board pack Gifts = the
   Overview over Nov 1 to Nov 30. Month close: "Every gift is receipted" counts gifts by the same rule; the bookkeeper's
   file says "R rows, $X: G gifts, and K refund or adjustment rows", with G = the board pack's Gifts. The ledger line says
   it counts every gift and refund line plus other income or expense.
7. **(Read only.)** Board pack Volunteer hours for 2026 so far = the Volunteers title's "N hours given so far in 2026". If
   someone erased or off the roster gave hours, the title says "(K hours of them by people not on the roster)".
8. **(Read only, Harborlight.)** Insights → Lapsing donors → open: the two Osric Ravensmere records read "(Beverly)" and
   "(Salem)", each with "Another record has this name. If they are one person, merge them in Data health." Off the happy
   path: Insights → Review, where one record can have two rows (one per gift): those rows keep the plain name.
9. **(Read only, org_stagewalk.)** Fundraising: the Atlas notes show one Ottoline line waiting at $6,345.50; the old $6,345
   line reads "Set aside: an older reading took $6,345 …". The bell's count is one lower than before.
10. **(Read only.)** Settings → Connections: press "N file tools" in the summary; exactly N cards show.
11. **(Read only.)** Major Gifts → Pipeline: Closed this FY shows $0 and "Nobody has said yes yet this fiscal year." when
    nobody has (never "Not set"), the same words as Home's Major gifts card; with a yes, both show the same dollars.
12. **(Read only.)** A profile with two or more gifts waiting for a thank-you: the right rail's Next step reads "For the $A
    gift on … and the $B gift on …", the same gifts the Next banner names.
13. **(Needs a write: org_stagewalk.)** Atlas on Dec 1 or later: "remind me to call Ottoline, due Nov 30": the reminder is
    due Nov 30 this year (overdue), not next year. "due Dec 20": this December.
14. **(Needs a write: org_stagewalk.)** Donors → Record a gift → type an amount → browser Back: "Leave without saving?".
    Keep editing keeps the amount. (Item 6's gift-form Back was not reproduced on staging; please send the exact clicks if
    it still drops the form.) Off the happy path: Donors → Import & tools → Import a spreadsheet → drop a file in → once
    the review shows, go to another page: no "Leave without saving?" (the file's read is the dialog's save).

**What could have broken nearby:** anything reading `thankBacklog.backlogWords` (Home's thank-you card line, the Thank-yous
drafts on Communications); the Major Gifts dashboard tiles (Committed this year now reads `pipeline.closedThisYear`);
Atlas's waiting lines on every page and the bell (a gift or pledge line whose amount lost its cents is set aside);
Insights' This week's five (names now carry a city when two records share a name); the Volunteers roster sentence;
Connections' summary filter; any dialog form's "Leave without saving?" after a save (a save now clears only its own form);
Atlas dates for "in <month>"-style phrases are unchanged, only a month with a day moved.

15. **(Read only.)** Home: click a stake on This week's five ("$15,000 a year of giving"): a drawer lists the gifts (or the
    open ask) and foots to the number; where Insights ranked by a different figure, the drawer's sentence says so. Click an
    amount in Recent gifts: that one gift. On a day with a meeting, Today's "Gave $X this year": that person's gifts this
    fiscal year, footing to $X.
