# HONEST-11 · no button on a screen is dead, no help article names a control that isn't there, and no setup step reads done while its thing isn't set up

**Why.** The fleet's night of 8 to 9 Dec (on 34a6d949) re-found standing gaps: places a new customer stops trusting
the screen. Each item was reproduced first, on staging as the walker in org_stagewalk (real clicks, Playwright), with
staging data read by SELECT only, or on a local fixture where staging had no such shape. Every new test was run against
origin/main and was red there. Built in three parallel worktrees (memberships and events; setup, connections and dead
controls; search and small misreads) and merged into one branch.

1. **Memberships.** There was no staff-side start path; the profile cell went silent when no level was for sale, and its
   link read "Add" while the help said "Add a membership". `AddMember.jsx` (find a person, level, how it was paid,
   "Record membership") sits beside the Members heading and posts the profile's own route, so the payment is one gift.
   Print called `window.print()`; it is now "Download PDF" (`GET /memberships/list.pdf`, the reports' PDF renderer,
   the screen's rows, filter and order from one query in `server/memberships/memberList.js`).
2. **Events.** The server accepted a goal; neither form had the field. New and Edit both carry "Goal ($)"; a negative
   goal is refused on create as on edit; the card's figures are plain figures (`EventCardFigure.jsx`), never a disabled
   button. The check-in kiosk counted early check-ins on a future event as checked in beside Came 0; it now reads the
   event's own figures with the org's today, says 0 and names the early ones.
3. **One state.** QuickBooks setup step 7 counted any books link, so a Xero link ticked it; one rule
   (`server/onboard/booksLink.js`) feeds Setup, its data and its signals. Constant Contact and Xero read "Needs attention ·
   connecting turned off" in lists and "Connected" in detail because the daily check ran on a worker without the OAuth
   app settings and stored that deployment fact; a check never stores it now (`checks.js` `LIVE_ONLY`), and old rows
   whose only reason was it read as passed.
4. **Dead controls.** A saved report's PDF downloaded silently through a detached link; `ReportFiles.jsx` uses the one
   download path and says "Making the PDF…", then names the file or says why it failed. A payout charge on no gift gets
   "Record as a gift" (`server/finance/payoutMatch.js`: the charge read from Stripe, written by `recordGift` with its
   PaymentIntent so it can never become a second gift). Auction drafts discarded elsewhere are archived, which the
   Auctions page didn't treat as gone; it does, and pending drafts discard there with Undo. Profile file names open the
   file (`GET /materials/:id/file`); uploads too large to keep are refused in words, and old name-only rows say so.
5. **Search.** ⌘K reads gift references (G-xxxxxxxx) and pi_/ch_/sub_ ids, still one statement. "No email" was the
   do-not-email flag; it is "Do not email", beside a real "No email address". Erased people follow TRUTH-2 everywhere:
   on no list and in no search, their gifts still findable as money, and their link opens a record that says it was erased.
6. **Small misreads.** Pinned tabs show the people count the Donors tab shows and re-read on return to the page. A
   refunds and chargebacks help article exists (undo a refund included), and the old slugs redirect to it. A first gift
   dated after today reads in the future tense (the one scheduled rule). A pledge's reminder line is built from what
   happened (`server/pledges/reminderWords.js`): reminders off, donor mail off, a failed send, or "N of 4 reminders sent".

**Left open:** why one $10 subscription's first charge never became a gift (recurring webhook path, outside this
build); the help-index flicker (not seen in a watch of staging /help); payout totals in search (payouts are read live
from Stripe, not stored).
