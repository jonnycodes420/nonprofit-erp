# FORMS-1 · For the fleet

**Surfaces changed:**
- A person's record → Giving → **+ Add Gift**, a gift's **Edit**, **+ Add Pledge** and a pledge's Edit. Cancel,
  Escape, Back, a rail link and a refresh with something typed now ask "Leave without saving?".
- Settings → Organization: the name editor (Cancel and refresh ask) and the board-pack address row (refresh asks).
- A group's page: **Edit name** (name and description, with Undo).
- Calendar: a Steward meeting's card has **Cancel meeting**, then Undo.
- A grant's page: Edit after Move Stage.
- Fundraising → Auctions: Bidding opens/closes, and an auction's Opens/Closes, are now a date box and a time box.

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** A person → Giving → + Add Gift → type 250 at once → press F5. The browser asks
   before leaving. Stay → Cancel: "Leave without saving?" → Keep editing keeps 250. Escape asks the same.
2. **(Needs a write.)** + Add Pledge → type 1200 → Cancel, Escape, then Back: each asks. Leave without saving closes
   it and nothing is saved.
3. **(Admin, needs a write.)** Settings → Organization → edit the name → type → Cancel asks; F5 asks.
4. **(Needs a write.)** Groups → any group you made → Edit name → new name and a description → Save. The page shows
   both at once, and "Saved. The group is called …" has Undo, which puts the old name back.
5. **(Needs a write.)** A person → book a visit for later this week (Steward's calendar) → Calendar → click it →
   Cancel meeting → Cancel the meeting. It leaves the Calendar at once. Undo brings it back with its prep task.
6. **(Needs a write.)** Grants → a prospecting grant → Move Stage to LOI → Edit: Status reads LOI.
7. **(Needs a write.)** Auctions → New auction → Bidding opens: type 12202026 in the date and 0630PM in the time, at
   1440 and at 390: it reads 12/20/2026 6:30 PM and saves as that.
8. **Off the path (needs a write):** + Add Gift → type an amount → Save. Then Back and F5 ask nothing: a saved form
   is not "unsaved".

**What could have broken nearby:** the profile's other inline forms (log a touch, tasks) still use their own guard.
Undo of a meeting cancelled from the profile (it now has Undo too, through the trash). Settings → Trash lists only
people, so a cancelled meeting never shows there. Grants' Edit for a grant whose stage changed in another tab. Any
auction whose saved time has seconds: the time box shows hours and minutes.

**Item 2 (lists after a save) is OPEN.** If you see a stale list again, note whether the browser window was in front
and visible when the save happened, and whether the list moved when you clicked into the window.
