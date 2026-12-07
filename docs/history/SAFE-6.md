## SAFE-6 · A gift a person types that is far outside the org's pattern, or already on file, is asked about on screen before it is written, through whichever door she used, and the number in the code, the brief and the PR is the same (2026-12-06)

Two fleet FAILs on staging (6 Dec, b338c03), W-1206-Gifts-03 and -04: a $750,000 Fenwick gift and a perfect copy of a
Fenwick gift, each "Nothing was saved", no question seen.

(1) **What the fleet saw, from staging's own log.**
- **What happened:** The window held one gift request: `POST /donors/<Fenwick>/gifts` answered **400** with 108 bytes,
  exactly the date refusal. The Date box was blank, and the route refused the date before it reached the outlier
  question, so the server never asked. The two duplicate attempts never reached the server. Typed with a date, staging
  asked correctly on both Record a gift and + Add Gift, and asked "Already on file" for the copy.
- **A second cause:** the shared confirm (`ConfirmDialog.jsx`) drew at z-index 500, under Atlas's GiftConfirm (700) and
  Finance's dialogs (1000). There, the question opened behind the sheet. `CONFIRM_Z = 5000` now.

(2) **One shared step asks.** `server/donors/giftAsks.js askBeforeGift` asks both questions (far outside, on file),
before any other refusal, and a replay of the same idempotency key asks nothing. The doors that call it before
`recordGift`: Record a gift (global, profile, + New person, Use that record), Log a touch with an amount
(`interactions.js`), To confirm (`routes/capture.js`), Atlas and voice (through the gift form, now with `askIfOnFile`),
Finance's log-as-gift and a meeting's gift (through the gift form). The deposit sheet keeps `depositFar.js`. Imports,
webhooks, POS, QuickBooks and recurring do not ask. `/agent/instructions/:id/confirm` has no client caller and does
not ask.

(3) **The browser shows it.** Every door's client goes through `lib/farOutside.js sendAsking`, the one handler; a 409
opens Steward's dialog with its sentence and two buttons. Record a gift and + Add Gift say "Type the date." beside
Date and send nothing when it is blank.

(4) **The number is 10.** `ORG_TIMES = 10` once the org holds `ORG_PATTERN = 10` gifts. The code header,
`docs/decisions/money-and-gifts.md`, `docs/fleet/SAFE-6.md` and SAFE-5's history line say 10; §S6.7 checks all four.

(5) **Leftovers.** `scripts/ops/safe5-leftovers.js --apply` stops the Monday email on reports whose last schedule was
removed and removes live schedules of deleted reports. It moved to the guarded writers.

**Tests:** real-shaped §S6 (`tests/lib/safe6GiftDoors.js`), the gift-path suite (a second conversation logging the
same gift), smoke-walk's `safe6GiftAsk` leg, and fleet W-1206-Gifts-03/04. No new suite.
