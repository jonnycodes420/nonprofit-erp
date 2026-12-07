# SAFE-6 · For the fleet

**The rule, said once:** a gift asks "Is this amount right?" when it is at least **10 times the org's largest gift**
once the org holds 10 or more gifts (`ORG_TIMES = 10`, `ORG_PATTERN = 10`, `shared/numbers/giftOutlier.js`). A young
org (fewer than 10 gifts) asks only when a gift is 100 times the person's usual gift and 10 times the org's largest.
A gift with the same person, amount to the cent and date as one on file asks "Already on file: $25 from <name>, <Mon
D>. Record it anyway?".

**What Jarvis's two FAILs were (6 Dec, staging, b338c03):** staging's log holds one gift request in the window: the
$750,000 for Fenwick was sent with a **blank date** and refused 400 for the date, before the question could be asked.
The duplicates never reached the server. The question also opened *under* Atlas's "Record this gift?" sheet and
Finance's dialogs, where nobody could see it.

**Surfaces changed:**
- **Donors → Record a gift** (also on Events and Grants): a cleared date box says **Type the date.** beside Date and sends
  nothing. **+ New person → "Use that record"** now asks "Already on file …" too.
- **A person → Giving → + Add Gift:** a cleared date box says **Type the date.**
- **A person → Log a touch** (call, meeting, note) **with an amount:** asks both questions. Go back saves nothing,
  the touch included.
- **Home → To confirm** (a photographed or forwarded check): asks both questions. Go back leaves the card waiting, and
  a new person is not added.
- **Atlas → "<name> gave $25 yesterday" → Record this gift? → Confirm:** asks "Already on file …" as well as the amount
  question, and the question now shows on top of the sheet.
- **Finance → a transaction matched to a donor → log it as a gift**, and **a calendar meeting's notes with a gift**: ask
  both questions in Steward's dialog (they showed the server's sentence as an error, with no way to say yes).
- **Every "Are you sure?" question** draws above every dialog and side panel.

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.) Jarvis's exact clicks.**
   - Steps: Donors → Record a gift → From: Fenwick Holdings → Amount 750000 → Save.
   - Right: "Is this amount right? This is 30,000 times their usual gift and 31 times the largest gift your org has.
     Record it?" with **Go back** / **Record it**. **Go back** writes nothing and keeps the form.
   - Off the path: clear the Date box, then Save. Right: **Type the date.** under Date, and nothing is sent.
2. **(Needs a write.) A perfect copy of an existing Fenwick gift.**
   - Steps: Fenwick's profile → Giving → note a $25 Check gift and its date → + Add Gift → $25, that date, Check → Save.
     Then the same through Donors → Record a gift.
   - Right: both ask "Already on file: $25 from Fenwick Holdings, Inc., <Mon D>. Record it anyway?". **Go back** writes
     nothing; **Record it anyway** writes exactly one.
3. **(Needs a write.) Log a touch with an amount.**
   - Steps: Fenwick → Log a touch → Call → "Handed over a check" → Amount 750000 → Save.
   - Right: the amount question; **Go back** saves neither the gift nor the call. Then Amount 25 with the date of a $25
     gift on file: "Already on file …".
4. **(Needs a write.) Atlas.**
   - Steps: Atlas → "Fenwick Holdings gave $25 on <the date of a $25 gift on file>" → Record → Confirm.
   - Right: "Already on file …" shows **on top of** the "Record this gift?" sheet, not behind it. Go back writes nothing.
5. **(Read only.) A young org asks nothing of its first large gift** (unchanged).

**What could have broken nearby:**
- Every other "Are you sure?" question (Delete, Leave without saving, Is <date> right?) now sits above every sheet.
  Check one still closes and its answer still counts.
- Log a touch without an amount, To confirm for a pledge form or a matching-gift letter: unchanged, they ask nothing.
- A check matched to a QuickBooks gift in To confirm still attaches the image and writes nothing.
- The deposit sheet's "Is this amount right?" for a line now goes through the same handler.
- Saved reports: `scripts/ops/safe5-leftovers.js --apply` stops the Monday email on reports whose last schedule was
  removed, and removes live schedules of deleted reports. Reports → Scheduled should list no schedule for a deleted
  report.
