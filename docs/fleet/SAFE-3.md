# SAFE-3 · For the fleet

**Surfaces changed:** the public giving pages and the org-wide giving form (a page whose Stripe can't take a gift
shows "This page can't take gifts online right now", the org's contact line, and no form; a refusal at checkout is a
sentence for the donor, never "Internal server error"). Settings → Connections → Stripe card (names Stripe's reason).
/status (a service with nothing measured in over 24 hours reads "Silent for N days" and the heading never says
"Everything is working" over it). The spreadsheet import preview (a question "Lines 3 and 4 of <file> aren't read as
rows: a quote mark on line 2 is never closed …" that holds Import until "Import without them"; "No amount column, so
this reads as a list of people, not gifts."; the receipt line "Not imported: …"). The gift form and Add gift dialog
(Anonymous now says exactly what it does), a person's Giving tab row ("Anonymous gift: public lists say Anonymous"),
the timeline, Drafts to review (an anonymous gift's draft says it is private), Reports → Acknowledgment backlog
("<name> (anonymous gift)"). Signing out (every other tab goes to the sign-in page). Home → Thank-yous → Mark all as
sent (Undo toast) and Settings → Recent changes ("Marked 39 thank-yous sent." with Undo), the audit log. Deleting a
gift (the timeline's "Gift deleted: $40 of Oct 2, 2026." line).

IDs: W-1204-Give-S1, W-1204-Status-S1, W-1204-Import-S1, W-1204-Import-S2, W-1204-Gifts-S3, W-1204-Session-S4,
W-1204-Thanks-S5, W-1204-Gifts-S6 (tests in `tests/fleet/`).

**Clicks to try for the next three nights:**
1. **(Signed out.)** Open /give/org-stagewalk. While the walk org's Stripe setup is unfinished: "This page can't take
   gifts online right now" and a line saying how to give another way, and no amount buttons or card form. Once
   Jonathan finishes that Stripe account, the form is back.
2. **(Needs a write: org_stagewalk.)** Settings → Connections → Stripe: the card says Stripe can't take payments yet
   (or names Stripe's own words for a refusal) and that the pages say they can't take gifts online.
3. **(Signed out.)** /status: no "Everything is working" while any service row reads "Silent for N days".
4. **(Needs a write.)** Donors → Import & tools → Import a spreadsheet → a CSV whose first row's Notes cell is
   `"Met at the fair` (no closing quote) with two rows under it. The preview asks about lines 3 and 4 and Import is held.
   Off the path: press "Import without them", import, and read the receipt: "Not imported: Lines 3 and 4 …" and, under it,
   "3 rows in this file = 1 gift row written + 0 set aside + 2 errored ✓" (never "0 errored"). Undo the
   import. Then fix the quote and choose the file again: three rows, no question.
5. **(Needs a write.)** Import a CSV with Name, Email, Date and no Amount: the preview starts "No amount column, so
   this reads as a list of people, not gifts." Close it without importing.
6. **(Needs a write.)** A made-up person → Add gift $40, tick Anonymous (the line under it says what happens) → Save.
   The gift row says "Anonymous gift: public lists say Anonymous"; Drafts to review has their draft by name, ending
   with "You asked that this gift be anonymous, so we won't name you anywhere public. This thank-you is just between
   us."; Reports → Acknowledgment backlog lists "<name> (anonymous gift)". A public page's recent gifts say Anonymous.
7. **(Needs a write.)** Two tabs, both signed in: Home in tab A, Donors in tab B. Sign out in tab A. Tab B goes to the
   sign-in page by itself with "You signed out in another tab." and its address in `next`; sign in and it lands back
   on Donors. Never "0 donors".
8. **(Needs a write.)** Home → Thank-yous: open each draft, then Mark all as sent. Let the toast go. Settings → Recent
   changes: "Marked N thank-yous sent." → Undo: every draft is back in Drafts to review and no gift reads Thanked. The
   audit log has one row "marked N thank-yous sent", never "Recorded a gift" N times. Undo works for an hour.
9. **(Needs a write.)** Delete a made-up person's $40 gift that hasn't been thanked: the timeline says "Gift deleted:
   $40 of <day>." and "Thank-you cancelled: …". Mark another $40 gift thanked, then delete it: only "Gift deleted".
   Undo the delete from Recent changes: both lines go.

**What could have broken nearby:** every public giving page and the embed form (they read the same `takesGifts`);
Fundraising → Pages Publish (still asks Stripe itself); "Started, not finished" (now counts a gift Stripe refused);
any CSV import door (Import a spreadsheet, Set up Steward for me, the concierge) since each reads the file through
the same line check; the thank-you queue's single Mark sent and its toast Undo; the gift delete's Recent changes Undo.

**Needs a write:** 2, 4 to 9 in org_stagewalk, never Harborlight.
