# GUARD-1 · for the fleet

GUARD-1 adds two guards and two small fixes. Every control on every screen is now clicked in CI, and every fleet FAIL a build has fixed is now a test.

## Surfaces changed
- **Top bar, the org pill:** the bordered organization name at the top right. It shows once a browser has been signed in to two orgs, or for a super admin. It is a button now.
- **Home, Major gifts card, "Open the pipeline"** (and the card's two dollar figures), for a person without the Major Gifts tick.
- **Lost and Found** (`/tools/lost-and-found`), "Run the free audit" before a file is chosen.
- **Settings → Branding:** the preview's "Primary action" is a picture of a button now, not a button.
- **Found by the new pass and fixed:**
  - **Tasks → a task → checklist "Add":** waits, with a title, until something is typed.
  - **Every Copy button** (40 of them: share links, the profile's email and city, API keys, giving-page links). When the browser refuses the clipboard, Copy now falls back and still copies, and says "Copied". On the profile, if even that fails, it says "Couldn't copy".
  - **Events:** the middle of an event card (the Raised tile) opens the event, like the rest of the card.
  - **Selected states:** Events' Upcoming/Past/All, Donors' Directory/Re-engage/…, Major Gifts' My portfolio/All portfolios and Calendar's Today say which is chosen (for screen readers too).

## Clicks to try for the next three nights
1. **(Read only.)** In a browser that has been signed in to two orgs, click the org pill in the top bar.
   - Right, for someone in one org: Settings opens on Organization.
   - Right, for someone in more than one org: the Switch organization dialog opens.
   - Off the path: press Escape in the switcher. You should be back where you were, still in the same org. Don't switch orgs in a shared browser.
2. **(Read only, Harborlight.)** As a staff member without Major Gifts (Settings → Team, the Major Gifts box unticked), open Home and click "Open the pipeline".
   - Right: you stay on Home, and a note at the bottom right reads "Major Gifts isn't open to you. An admin can give you access in Settings, Team."
   - The note goes away after 8 seconds, or with its ✕.
   - Off the path: click it twice. One note, not two.
   - When ACCESS-4 lands, the card isn't drawn at all for this person. That is right too.
3. **(Read only.)** As a person with Major Gifts, click "Open the pipeline".
   - Right: Major Gifts opens on the Pipeline, as before.
4. **(Read only.)** Go to `/tools/lost-and-found` and click "Run the free audit" without a file.
   - Right: the file picker opens, and under the button the page says "Choose a CSV or Excel file from your computer to start the audit. Nothing is read until you pick one."
   - Off the path: cancel the picker. The line stays and nothing is read.
5. **(Read only.)** Home → the Thread's "N are coming up · Show them", then "Show one at a time".
   - Right: the list folds back to the opened row, and "Show them" is back.
   - On main, locally, this click folded the list back. If the walk still sees nothing happen, note the count beside "Show them" and how many rows the Thread showed.
6. **(Read only.)** Open a person → Notes → "Add a note about them" → "Attach a file".
   - Right: the system file picker opens.
   - Automation sees this as a file chooser, not as a change on the page. The CI pass counts a file chooser as an answer.

7. **(Read only.)** Events → click the middle of an event card, on the Raised box.
   - Right: the event opens.
   - Off the path: click the Raised dollar figure itself. Its rows open, not the event.
8. **(Needs a write: org_stagewalk.)** Tasks → open a task → checklist.
   - Right: with nothing typed, Add is greyed and its tooltip says "Type an item first". Type an item: Add adds it.
9. **(Read only.)** Open a person, then click their email address in the line under the name.
   - Right: it reads "Copied" for a moment, and the address is on your clipboard.
   - Do the same with Peer-to-peer's or Auctions' "Copy". Each one says it copied.

## What could have broken nearby
- Every move to Major Gifts from elsewhere for someone without it, such as an older Fundraising link to the pipeline. It lands on Home with the note, where before it landed on Home in silence.
- The top bar's layout at 1440 and 390. The pill is the same size, now with a pointer cursor.
- Branding's preview card.
- Anything that copies: share links, API keys, invite links. Copy now goes through one fallback at boot.

## Needs a write
- None of the clicks above writes.
- CI's every-control pass does write in its own local demo (it plans threads and moves sections). Nothing on staging.
