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

**After the merge (#915).** `staging/atlas` went red on #913: it demanded "Nobody" for "Who should I thank first?" while
Atlas rightly named the older gifts. The check now demands their number, as Acknowledgments counts it, and refuses "Nobody"
while any wait. The build changed a sentence that a staging-only check reads, and nothing before the merge runs that check
on an organization whose only waiting gifts are older ones; `tests/atlas28-ground-truth.test.js` does now.

**#915's first CI run (51453722057) was red on slow machines, not on code.** Shards 1 and 6, two separate runners, slowed
over the same minutes (about 23:01 to 23:16 UTC, 23 Dec). On shard 1 four suites in a row took well over 3 times their usual
seconds, then the rest ran normally; three suites (menu-deletes, comms2-statement-total, numbers9-agree) met their 300 s
limit. Each then ran 30 times on CI without a red (Repeat 51462830551), and menu-deletes passed in 19 s straight after
import-systems, the order it had stopped in. No limit was raised and nothing was quarantined.
