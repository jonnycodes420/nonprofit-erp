# SAFE-5 · For the fleet

**Surfaces changed:**
- **Donors → Record a gift**, both for someone on file and for **+ New person** (quick add's door):
  - A gift far outside the org's pattern now asks "Is this amount right? This is N times the largest gift your org has. Record it?" with **Go back** / **Record it**, including for a brand-new person. An org asks once it has ten gifts or more.
  - The same person, amount to the cent and date as a gift on file asks "Already on file: $25 from <name>, <Mon D>. Record it anyway?" with **Go back** / **Record it anyway**.
- **A person's profile → Giving → Add gift** asks the same two questions.
- **Fundraising → Money in → Deposits → Add a deposit:** recording the slip asks about a far-outside line, naming it ("$… from <name>: This is N times…"). Go back writes nothing.
- **Atlas** ("<name> gave $… today" → Record → Confirm) asks the same question before it records.
- **Every dialog drawn by the shared dialog** (New campaign, Add a volunteer and the rest), once something is typed: **Escape**, the **✕**, **Cancel**, **Close** and a click outside it ask "Leave without saving?" with **Keep editing** / **Leave without saving**. With nothing typed they close at once.
- **Reports → Board → Make the board deck:** a line under the button now says "Downloaded board-deck-<date>.pdf (N KB)…" with **Open it**, or why it was not made.
- **Reports → Board pack:** the Period picker has **This quarter so far**. The pack reads "Oct to Dec 2026, so far (to <date>)", and **PDF** says what it downloaded.
- **Reports → a saved report you made:**
  - The report has a **Delete** button. It asks first ("Its N schedule(s) stop with it. Its Monday email stops…"), and a toast offers **Undo**.
  - The rail label after the name reads the report's live schedule (weekly, monthly or quarterly), or nothing.
  - Removing a report's last schedule also stops its Monday email, and Undo restores both.
- **The impossible-input forms:**
  - Events → New event with the end date before the start: "The event ends before it starts…".
  - A task due before 1970: "A task can't be due before 1970. Check the year."
  - Grants → Add a grant with a negative Ask: "A grant amount can't be below zero…".
  - Volunteers → Add a volunteer with a bad email: "\"…\" is not an email address…".
  - The API refuses all four the same way.

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.) $750,000 to a new person.**
   - Steps: Donors → Record a gift → type a new name → + New person → amount 750000 → Save.
   - Right: the "Is this amount right?" question names "N times the largest gift your org has". **Go back** leaves the form open with nothing written.
   - Then **Record it**: the person and the gift are added once.
2. **(Needs a write.) $25 three times.**
   - Steps: record $25 today for one person by Record a gift, then again, then again.
   - Right: the second and third ask "Already on file: $25 from <name>, <today>. Record it anyway?". Go back writes nothing, and **Record it anyway** writes exactly one more.
3. **(Needs a write.) The deposit sheet.**
   - Steps: Add a deposit → paste one line "<new name><tab>750000", slip total 750000 → pick a fund → Record deposit.
   - Right: the far-outside question names the line. **Go back**: the Deposits list has no new deposit.
4. **The New campaign dialog.**
   - Steps: Fundraising → Campaigns → New campaign → type a name → press Escape.
   - Right: "Leave without saving?" appears. **Keep editing** keeps the name. Repeat with the ✕, Cancel and a click outside: each asks. **Leave without saving** closes it.
   - Off the happy path: open it again, type nothing, press Escape. It closes with no question.
5. **Make the board deck.**
   - Steps: Reports → Board → Make the board deck.
   - Right: a PDF downloads and the line under the button says its name and size, with Open it.
   - Then Board pack → Period → **This quarter so far**: the heading reads "Oct to Dec 2026, so far (to <today>)", and PDF downloads it.
6. **(Needs a write.) A saved report.**
   - Steps: Build a report → save it → Send on a schedule → add a weekly schedule → close.
   - Right: the rail shows "· weekly". Remove the schedule: the label goes and the toast says the Monday email stops too.
   - Then **Delete** on the report → confirm: it leaves the rail.
   - Off the happy path: **Undo** brings it back with its schedule and label.
7. **(Needs a write.) The impossible inputs.** Events → New event Dec 6 to Dec 1; Grants → Add a grant, Ask -10000; Volunteers → Add a volunteer, email "not-an-email". Each refuses at Save in one sentence and nothing is created.
8. **As the officer (staff)**, repeat 1, 4 and 5. Each should behave the same. Delete shows only on a saved report the officer made.

**What could have broken nearby:**
- **Imports and the far-outside question.** The importer's preview warning uses the same rule file (`shared/numbers/giftOutlier.js`) but without the new org-pattern branch, so its behaviour should not change. Still, an import with one huge row should warn exactly as before.
- **Gift edits** keep their own far-outside question.
- **Tell Steward (voice) gifts** go through the gift form route.
- **Every other dialog using the shared Modal** now asks on Escape, backdrop and Cancel after typing. Look for a dialog that should close silently after a successful save: its save must not ask.
- **File downloads that share the download helper**: grant documents, conversation attachments and import receipts.
- **Saved dashboards.** Their Delete and filters still use the browser's alert, which is the next build's work.
- **The Monday email** (`saved_reports.schedule`) for reports that never had a REPORTS-6 schedule is unchanged.
- **Task due dates** written by quick add or Atlas now refuse a year before 1970 or more than ten years ahead.

No secrets, no customer names, nothing from prod.
