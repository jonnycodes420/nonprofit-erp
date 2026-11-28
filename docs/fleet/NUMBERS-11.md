# NUMBERS-11 · for the fleet

## Surfaces changed
- **Home:** the Thank-yous tab (Mark sent and Skip with an Undo toast) and the rail's Thank-yous card.
- **Donor profile:**
  - the Giving list (Mark not thanked, the count's period);
  - Next move and the rail's Next step;
  - Room to give;
  - the Gift History header.
- **Home's deck:** this week's five.
- **Finance:** the line under Posted / Waiting to post / History, and each bucket's sentence.
- **Finance → Funds:** Merge funds, with Merge into X.
- **Reports:** Annual report and Year over year (the donor count).
- **Required-field messages:** Record a refund, Undo refund, Add a grant, the profile's pledge form, Recurring plans
  recorded by staff, and Record a gift.
- **Leave guard:** "Leave without saving?" on New Event, New grant and every shared dialog.

## Clicks to try for the next three nights
1. **(Needs a write: org_stagewalk.)** Home → Thank-yous → Read the draft → Mark sent.
   - Right: a toast "Marked <name>'s $X gift thanked. Steward sent nothing." with Undo, still there after 30 seconds.
     The tab's count drops by the draft's gifts within a few seconds when the gift is inside the tab's window (gifts
     since the date the rail names). A draft for an older gift leaves the count as it is. Checked on staging 28 Nov:
     144 → 143 → 144 with Undo.
   - Press Undo: the row and the count come back.
2. **(Needs a write: org_stagewalk.)** On another draft, click Skip.
   - Right: "Skipped the thank-you for …" with Undo. Undo brings the row back.
3. **(Needs a write: org_stagewalk. Off the path.)** Mark sent, close the toast with ×, then open the person → Giving.
   - Under ✓, click "Mark not thanked". Right: it reads "Not yet", the draft is back on Home, and the "Thank-you
     sent." line is gone from the timeline.
4. **(Read only, Harborlight.)** Open Tidewater Community Foundation.
   - Next move names "$7,500 and $7,500", never "$15,000".
   - No one whose header says they gave twice or more shows "First gift, no second yet" on Home's deck or the profile.
5. **(Needs a write: org_stagewalk. Off the path.)** Give a new person two gifts on one day.
   - Right: the move is a second-gift move, not "First gift".
   - Delete one of the two gifts: the move comes back as "First gift".
6. **(Read only.)** On a profile with a Room to give line "gave $X once … usually gives $Y", $Y equals the Average gift
   tile.
7. **(Read only.)** On a person with several open pledges:
   - the pledge move reads "One of N open pledges (…), $Z still to come in all";
   - $Z equals the pledges' balance.
8. **(Read only.)** On a person with an open thank-you step and a newer unthanked gift, the thank-you banner and the
   rail's Next step name the same gift and date.
9. **(Needs a write: org_stagewalk.)** Record a $75 gift and refund it in full, then record a gift dated next month.
   - Right: Finance's line under the three buckets names 1 refunded in full and 1 scheduled, and everything adds to
     "N gifts on file".
   - Each count opens its gifts.
10. **(Needs a write: org_stagewalk. Off the path.)** For someone whose only gift this fiscal year is refunded in full:
    - the Annual report and Year over year give the same donor count;
    - Undo the refund, and both go up by one.
11. **(Needs a write: org_stagewalk.)** Finance → Funds: add "Scholarships" beside "Scholarship Fund".
    - Right: Merge funds shows one line with "Merge into Scholarship Fund", which opens the preview.
    - Close it: both funds stay.
12. **(Needs a write: org_stagewalk.)** Refunds.
    - Open a gift → Refund → Record the refund with Reason empty. Right: "Say why it is being refunded." beside Reason,
      with the cursor in it.
    - Record it with a reason, then Undo refund with Why empty: the same message, beside Why.
13. **(Needs a write: org_stagewalk.)** Grants.
    - Grants → Add a grant → Save grant with no Funder: a message beside Funder.
    - Leave Ask empty: it reads "e.g. 50,000".
    - Type 10,000: the board shows $10,000.
14. **(No write.)** Events → New event, type a name, press browser Back. Right: "Leave without saving?".
    - Keep editing keeps the name.
    - Click Grants in the rail and choose Leave without saving: you land on Grants.
    - Type again and reload: the browser asks.

## What could have broken nearby
- Drafts to review's Undo on I sent it (it shares `/unsent`), and the Acknowledgment backlog and the thank-you counts.
- Home's Grow and Keep counts: two gifts on one day now count as a second gift. Stored Insights rebuild once after
  deploy.
- Anything that reads `GIVERS`: Fundraising's givers, Top donors, stored report answers.
- Import's fund matching: it now asks on plural look-alikes.
- Every shared dialog now asks on Back after typing. The email editor and the profile forms have their own guard.
- Home's first-look budget is 251 of 253 KB.
