# ATLAS-14 · Atlas in context: it sees the screen, proposes the fix, and does it once you approve

30 Nov 2026. Jonathan's bar: Rillet's "Aura in Context", inside Steward's line (Atlas reads, drafts and proposes; a
person approves every write; nothing reaches a donor and no money moves without a person).

- **What was there.** Atlas already had a proposal card (SENDS-1: a call, a note, a follow-up, a draft, saved by Save)
  and the Agent's signed header for writes through a screen's own route (AGENT-2). It did not know the page behind it
  beyond a profile's donor, and it refused every merge, every deposit and every fix to data.
- **The screen.** Rather than teaching each page to describe its numbers, the dialog reads the `<Figure>` elements on
  the page (FIX-60 already stamped each with its source, params and cents) and the few things a page registers. The
  server re-asks each figure of its source, so "why is this number" is the source's own sentence and value, and a
  figure drawn before a change is said beside the live one instead of being trusted.
- **The card.** A new table, `atlas_fixes`, holds the card and the plan. Approve and Undo are thin: they run the plan's
  calls as the person through `agentCall` with `via: "atlas"`, and the audit middleware names the row "Atlas" with the
  approver's id and a `system:atlas` summary.
- **Two routes were missing.** Recording a bank deposit for a chosen set of gifts had no route (FIX-59's
  "They were already deposited" marks a whole run), so `POST /finance/deposits/record` was added, with Finance's own
  Undo. Fixing a set-aside import row had none either, so `POST /imports/:id/set-aside/fix` writes each fixed row
  through `recordGift` under the import's id and moves it from "set aside" to "gifts" on the receipt, which still foots.
- **Found on the way.** `amountFromWords` reads "$6,345.50" as $6,345 (a comma-grouped number drops its cents). The
  deposit match reads the slip's amount to the cent itself; the shared reader is the next brief's to fix, with its own
  test, because gifts and pledges read through it.
- **Planted.** Running the plan as the card is stored (a write before Approve) turned the suite red at §1 and §2's
  first check (the gift was on the Building Fund before Approve). Dropping the Approve route gate let a tampered plan
  reach a send route and turned §1's tamper check red.
