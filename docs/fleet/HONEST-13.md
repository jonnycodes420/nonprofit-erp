# HONEST-13 · For the fleet

**Surfaces changed:**
- Fundraising → Money in → Recurring giving (and Finance → Recurring giving): a second sentence under the monthly total says how many plans are listed, and which are counted.
- Memberships → Members, its PDF, and Membership on a person's record: a canceled one reads "Canceled <day>"; canceled ones come last.
- Canceling a membership (today, or at term end) takes away its open renewal step and task, and stops its "Membership ending soon" journey. Undo puts them back.
- Reports → the report builder: is, is not and is one of ignore capitals on every text field.
- Journeys → Turn it on: refused with a reason beside the button when a step is empty.
- Settings → Your Data → Export all data (CSV) → What is in it: the zip's own files, README.txt included.
- Settings → Privacy: a new "Atlas and AI" card.

**Clicks to try for the next three nights:**
1. **(Read only.)** Recurring giving: add up the second sentence. Listed = running + paused + canceled + declined; running is the headline's plan count; listed is the number of rows. **Off the path:** pick Canceled in the status filter; the sentences do not change, and the rows match the canceled number.
2. **(Needs a write: org_stagewalk.)** Add a member, open their record, Cancel membership → Cancel today. The Members list reads "Canceled" with today's date, at the foot of the list; the PDF says the same. Undo from Recent changes: the expiry is back. **Off the path:** choose At term end instead; it still shows its expiry and "won't renew".
3. **(Read only.)** Report builder → People → Stage is "Prospect", then "prospect", then "PROSPECT": one count. Stage is not "Prospect": everyone else.
4. **(Needs a write: org_stagewalk.)** Create a journey, clear step 1's name and, without saving, press Turn it on: "Step 1 is empty…" beside the button, and it stays off. Fill it in, save, turn it on, turn it off, remove it. **Off the path:** add a step and leave it "New step"; after saving, turning it on is still refused.
5. **(Read only.)** Export all data (CSV), open the zip, and compare its files with What is in it, name by name.
6. **(Read only.)** Settings → Privacy → Atlas and AI → the link opens Your Data with the switch. As staff, the card says an admin can turn it off.

**What could have broken nearby:**
- The dashboard's Recurring tile, the Recurring dashboard and Atlas's count of plans, which read the same headline sentence (unchanged).
- Saved reports with a text filter: one that matched by exact capitals can now hold more people.
- Saving a journey that is already running with an untouched "New step" is refused until the step is filled in or removed.
- Deleting the gift that paid for a membership, which cancels by the same path.
- Stop and Undo on a person's journey, which share the code the cancel now uses.

**Needs a write → org_stagewalk:** clicks 2 and 4.
