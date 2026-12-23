# FIX-86 · No gift is hidden from the person who has to thank for it, deposit it or trust it (2026-12-23)

**Class:** a screen that says "all done" when it isn't.

1. **Gifts from before Steward can be thanked.** The older drafts sat in a section with no buttons, and every "everyone is
   thanked" sentence counted only gifts since Steward. One count (`shared/numbers/thankBacklog.js`), one row for both lists.
2. **The thank-you's first frame.** `GiftConfirmation.jsx` drew nothing until its first read answered. Stripe's return
   address now carries the amount and how often (`server/give/returnFacts.js`); the words are `shared/giftStartWords.js`
   `comingFacts`. After half a minute it says the gift went through and who can confirm the rest.
3. **One story per connection.** Staging's four Stripe gifts belonged to people deleted since: the "taken" line counted
   them, the 30-day figure did not. `proof.js realActivity` now uses the figure's own rule (`connectionGifts.js KEPT`) and
   says the removed ones apart. The QuickBooks company's name is kept on the connection (`server/qbo/companyName.js`).
4. **A charge that is no gift.** The hourly check held these in memory for /status alone. It now keeps each one for its own
   organization (`stripe_unrecorded`), and Finance answers it (`server/finance/unrecordedCharges.js`): Record it goes through
   `recordGift`, keyed by the payment, after asking "Same gift?"; Not a gift is remembered. The payer's name and email are
   cleared once answered.
5. **A gift on file goes on a deposit.** `server/core/deposits.js`. A slip looks back 14 days for the same check; main
   wrote a second gift when the check had been typed days before the slip's date. A $0.00 deposit is refused.
6. **A failed card is a task.** Two causes: the Calendar kept a deleted person's task and left out an admin's unowned ones,
   and a running plan's failed card never opened a task at all (`server/core/cardFailed.js`). Home, Tasks and the
   Calendar read `shared/numbers/taskDue.js`.
