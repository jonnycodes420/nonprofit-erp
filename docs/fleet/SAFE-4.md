# SAFE-4 · For the fleet

**Surfaces changed:** Fundraising → Money in → Acknowledgments (a new **Skipped (N)** list under the drafts, each row with
**Restore**; Recent changes gets a "Skipped the thank-you…" line with Undo). A person's profile → Giving → the Membership
cell (**Cancel membership**, its three-way confirm, an "Ends <date> and won't renew." line) and the gift list's
**Delete** (a second question when the gift paid for a current membership). Fundraising → Campaigns & pages →
peer-to-peer card (**Turn it on** now asks first; **Turn off peer-to-peer** on the same card, admin only, with Undo).
Fundraising → Money in → Deposits → Add a deposit (an **On file** line state, "Already on file: $… from …, <date>", a
**Record it anyway** tick, "+ $… already on file" in the arithmetic, and "N lines already on file, $…, left out." in the
recorded summary). A gift's **Refund** (a full refund cancels its waiting thank-you task; a partial refund adds a note
to the task; Undo refund puts either back). A person's Volunteer hours and Volunteers → hours rows: **Remove** now asks
"Delete 3 hours on Nov 14, 2026 for …?" and gives an Undo.

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** Acknowledgments → Read the draft on any waiting thank-you → Skip. The list loses
   it and **Skipped (1)** appears: "The $… thank-you to <name> for <gift date>. Skipped <today> by <you>." Press
   **Restore**: "<name>'s thank-you is back in the list to send." and the draft is back in the list above. Skip again,
   then open Recent changes and press Undo on the skip line: same result.
2. **(Needs a write.)** A person with a current membership → Giving → Membership → **Cancel membership**. The dialog
   offers Keep it / At term end (<date>) / Cancel today. Choose **At term end**: the cell reads "Ends <date> and won't
   renew." and the toast has Undo. Press Undo: "…membership is current again, to <date>." Repeat with **Cancel today**:
   the membership shows Cancelled; Undo brings it back.
3. **(Needs a write.) Off the happy path.** Give that person a gift that pays for the membership, then press **Delete**
   on that gift. After "Delete this gift?" a second dialog asks "This gift paid for the <level> membership. Cancel the
   membership too, or keep it?" Choose **Don't delete**: nothing changes. Then **Delete, keep the membership**: gift
   gone, membership still current. (Undo the delete from Recent changes afterwards.)
4. **(Needs a write, admin.)** Campaigns & pages → a draft page with peer-to-peer off → **Turn it on**: "Supporters will
   be able to make their own pages for <page>." → Turn it on. Then **Turn off peer-to-peer** → Turn it off: "Turned off
   peer-to-peer for <page>…" with Undo, and the picker reads "(not peer-to-peer yet)" again. As the officer the card
   shows no Turn off button. If any supporter page under it has a gift, Turn off refuses and says how many.
5. **(Needs a write.)** Give a made-up organisation "X Boatworks, Inc." a $1,000 gift dated a past day. Deposits → Add a
   deposit → that date, slip $1,250, paste "X Boatworks⇥1000" and "X Boatworks⇥250" → Read. Line 1: **On file**,
   "Already on file: $1,000 from X Boatworks, Inc., <Mon D>", Record it anyway unticked; line 2 is on the existing
   person (no "New donor"). The arithmetic reads "$0 in gifts + $1,000 already on file + $250 still to answer = $1,250".
   Pick a fund for line 2 and record: one gift written, "1 line already on file, $1,000, left out."
6. **(Needs a write.)** Give someone a $100 gift today (its thank-you task appears), Refund $100: the refund sentence
   says the thank-you task was cancelled and the task leaves Tasks. Undo refund: the task is back. Refund $40 on
   another $100 gift: the task stays and its note reads "Partly refunded: $40 of the $100 gift…".
7. **(Needs a write.)** A person's Volunteer hours → Remove on a row: "Delete N hours on <Mon D, YYYY> for <name>?" →
   Delete: "Deleted N hours on … for <name>." with Undo; Undo puts the row back.

**What could break nearby:** the deposit sheet's other states (placed / needs you / not a gift / new donor) and its
footing (a slip with an on-file line still balances); the importer's person match is now read by the deposit sheet,
so a slow org snapshot shows as a slower Read; membership renewals and the nightly expiry sweep (a term-end
cancellation must not renew and must cancel after expiry); refund receipts and Undo refund; the giving-page editor's
peer-to-peer switch; every Remove that goes through the volunteer removals (shifts, hours).

**Which checks need a write in org_stagewalk:** all of 1 to 7. Nothing here is checkable read-only except that the
Skipped list and the On file line render for data already present.
