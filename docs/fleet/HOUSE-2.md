# HOUSE-2 · For the fleet

HOUSE-2 is two PRs. The first (branch `split-house2`) is a move only: no screen, sentence or number
changed. The second (branch `house-2`) adds its own lines below when it merges.

## Surfaces changed

PR 1: none on purpose. These read modules that were renamed:
- **Every screen with a dollar amount** reads cents through `server/money/cents.js` (it was `server/money/money.js`).
- **A donor's First, Largest and Average; a campaign's and goal's raised total; an event's raised total and story;
  Fundraising's pledges and "against last year"; /ops Numbers** read `server/numbers/screenTotals.js`
  (it was `server/numbers/numbers.js`).

PR 2 (every download says what happened). A line at the foot of the screen, or beside the button where there was
already a place for it, names the file and its size with **Open it**, or says why it was not made:
- **Reports:** any report's CSV and PDF, a board dashboard's PDF, the board deck, a saved dashboard's PDF, the rows
  behind any figure, the schedule preview. **Finance:** the month-close files. **Fundraising:** letters, labels,
  a campaign's lists, the major gifts brief, Top 100, the screening file, fundraisers by campaign.
- **Donors:** the directory's export, receipts, the gifts CSV, the impact summary, a person's data, member cards.
  **Volunteers:** hours, shifts, the list, an applicant's file. **Surveys**, **Imports** (the receipt, the Move
  Report, rows set aside), **Tasks** (add to calendar), **Settings** (every export, the audit log, issued receipts,
  the sample receipt, recovery codes, the signed agreement, the DPA), QR codes, /ops, and the free tools on the site.

## Clicks to try for the next three nights

1. **Donors → open a person with several gifts.** First, Largest and Average match the night before;
   click Average and the rows behind it foot to it.
2. **Fundraising → a campaign with a goal.** Raised is the same on the card, in the campaign and in the rows it opens.
3. **Off the happy path (needs a write, org_stagewalk only).** Add a $33.33 gift by hand, read $33.33 on
   the profile, Home and Finance; then delete it and Undo. Each figure returns to what it was, to the cent.

4. **Reports → Board → Export PDF (any board), then Settings → Data → Export as JSON.** Each ends in a line naming
   the file, with Open it. Open it shows the file; × closes the line.
5. **Off the happy path.** With the page open, go offline (or block the API address), then press the same two buttons.
   The line says Steward could not reach the server and stays until it is closed. Nothing is saved.
6. **As an officer (staff):** Donors → a person → Download gifts CSV; Volunteers → Report → Export. Same line.

## What could have broken nearby

Any answer to Atlas with an amount, receipts and year-end statements, pledges, refunds, imports' footing
and the QuickBooks and Xero sends: all of them format or parse money through the renamed module. After PR 2: the name a
file is saved under, a button left saying "Making..." after a failure, and the Undo toast (the line sits above it).

## Needs a write

Click 3 only, in org_stagewalk.
