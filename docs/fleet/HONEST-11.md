# HONEST-11 · For the fleet

**Surfaces changed:**
- Fundraising → Memberships: "Add a member" beside the Members heading; "Download PDF" replaces Print.
- Donor profile → Giving → Membership: "Add a membership" (or, with no level for sale, "No level is for sale: add one on
  Memberships first.").
- Events: New event and Edit event have "Goal ($)"; the card shows the goal as a plain figure. Check-in screen on a
  future event: "0 of N checked in" plus a sentence naming guests marked in early.
- Setup: step 7 (QuickBooks) is done only when QuickBooks is connected.
- Settings → Connections: Xero and Constant Contact show one state in the list and in the card.
- Reports → a saved report → PDF / CSV: "Making the PDF…", then the file named with Open, or why it failed.
- Finance → Payouts → a payout → a line "Not a gift on file": "Record as a gift" and a person search.
- Auctions → an auction → Closing notes: × on a pending draft, with Undo.
- Donor profile → Files: the file name opens the file; a row kept by name only says so.
- ⌘K search: gift references (G-xxxxxxxx), pi_/ch_/sub_ ids; erased people are in no search.
- Donors → Filter → Communication: "Do not email" and "No email address".
- Donors: pinned tab counts match the Donors tab and refresh when you come back to the page.
- Erased person's record (by link): a banner says the details were erased and when.
- Help: "Refunds and chargebacks" (record, undo, chargebacks); /help/undo-a-refund, /help/refunds and /help/undo-refund
  redirect to it.
- Next moves (insights): a first gift dated after today reads "set for <date>. It hasn't come in yet."
- Donor profile → Giving → pledges: the reminder line says what happened ("No reminder sent: …" with the reason, or
  "N of 4 reminders sent").

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** Memberships → Add a member → type a made-up person's name → pick → a level → How was
   it paid? → Record membership. They appear in Members. **Off the path:** do it again for the same person: "…already holds
   a … membership… Renew it rather than adding a second."
2. **(Read only.)** Memberships → Download PDF: a .pdf with the same rows; the tab stays responsive. Filter to Cancelled
   first: the PDF has only those rows.
3. **(Needs a write: org_stagewalk.)** Events → New event → Goal ($) 8000 → Create the event: the card reads Goal $8,000.
   Edit event → clear the goal → the card reads "None set" as text, not a button.
4. **(Read only.)** Events → the Mar 13 2027 walker event → Check-in: "0 of N checked in", the early sentence, Came 0.
5. **(Read only.)** Setup: with only Xero connected, step 7 is not done and offers Connect QuickBooks. Settings →
   Connections → Xero and Constant Contact: the badge and the card sentence agree.
6. **(Read only.)** Reports → saved report "W13 Dec3 Test Schedule" → PDF: "Making the PDF…", then a sentence with Open
   it. Click it again: a second file, no stuck state.
7. **(Needs a write: org_stagewalk.)** Finance → Payouts → Dec 9 $115.31 → the $10 line → Record as a gift → a made-up
   person. The line links to them. **Off the path:** try again on the same line: refused, it is already a gift.
8. **(Needs a write: org_stagewalk.)** Auctions → "E4 auction e4a62t" → Closing notes → × on a draft: gone; Undo brings it
   back; delete again and re-run the drafts: a fresh one.
9. **(Needs a write: org_stagewalk.)** A person → Files → upload a small PDF → click its name: the file downloads.
10. **(Read only.)** ⌘K: `G-80B4A3C9` and that gift's pi_ id each find the $25 gift; `Erased` finds no person. Open an
    erased record by link: the banner.
11. **(Read only.)** Donors → Filter → Communication → "No email address" = yes: the people with no address (about 37 in
    the walk org). "Do not email" = yes: only the flagged. An empty result reads as empty, not an error.
12. **(Read only.)** Donors with households together: the pinned "All" count equals the Donors tab count.
13. **(Read only.)** /help/undo-a-refund lands on Refunds and chargebacks; searching help for "refund" finds it.
14. **(Read only.)** An overdue pledge in the walk org: "Nd overdue · No reminder sent: …" with the real reason.

**What could have broken nearby:**
- Profile membership cell and Memberships list (one add route, one list query shared with the PDF).
- Event pages, the Events list and event reports (goal and the figures' today).
- Setup checklist and Home's setup signals (one QuickBooks rule); /status connection cards (stored checks).
- Report Builder downloads (one download path); Finance payouts and gift totals (a payout line written as a gift through
  recordGift); Communications → Drafts (archived auction drafts).
- Donors list filters, saved views and exports that name "No email"; household detail and export labels.
- Global search ranking and every kind it returns; erased records on lists, reports and the profile.
- Help centre search and its prerendered pages.

**Left open:** the help-index "Refunds and chargebacks" flicker was not seen on staging; payout totals are not searchable
(payouts are read live from Stripe); why one subscription's first charge never became a gift.
