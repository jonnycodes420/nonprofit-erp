# CONNECT-5 · the same payment is in Steward exactly once, whichever way it comes in

**Why.** SQUARE-1 kept three promises for Square: say when it isn't reading, never count a gift twice, show the first read before it is written. The other sources had adapters of their own, and file import, the gift form and the giving pages never went through a source at all.

**What was wrong, adapter by adapter** (read in the code; red on main in `tests/connect5-every-source.test.js`: 64 passed, 48 failed there, before the webhook's section was written; that section has 11 red checks when the webhook doesn't ask)
- PayPal's first read stopped after three empty months, so an older gift never came in, and it marked the history as read.
- Stripe's history called a charge with $20 of $500 given back "refunded" and left all of it out. A charge naming only a customer had nobody.
- Givebutter did the same with a partly refunded or a disputed gift, and looked at only the first hundred recurring plans.
- Zeffy put a partial refund in a note.
- No source took money given back off a gift that was already here.
- A file row and a gift form were never compared with a source's payment.

**One rule, one place.** The match moved out of `helpers-2.js` to `server/connections/sameGift.js`. The preview, the read, a file import (three doors) and the form call it. It only ever asks.

**A refund is told two ways** (one refund with an id; or a running total on the payment), sometimes both. `gifts.source_refunds` keeps what each provider has said and how much is recorded, so any order and any repeat is one refund. An undone refund stays counted, or the next check would put it back.

**The donation webhook asks before it writes a person**, not only before it writes a gift: a donor typed with no email and then giving online with one used to become two people. Three things read "a Stripe payment with no gift" as a fault, and now know one may be waiting: the donor's own confirmation page, the started-not-finished list (which would have drafted "your gift didn't go through" to someone who had paid), and the hourly check behind /health.

**The walk found what the suites did not.** The connection panel drew itself once more after every answer (two siblings shared a React key, on main too). The header counted a source that had just come in as needing someone, because its nightly check had not run: Import now runs it. A stored "nothing in 8 days" outlived the gift that ended it.

**Staging's re-check found two more.** Constant Contact read "Moving · 0 records updated" beside "Nothing has been sent from it yet", because a read was taken for a movement (`server/connections/emailMoved.js` now answers what last moved). And a file's question said the file was imported on the gift's own date.

**A matched gift counts as its source's.** A person who typed a year of payments and matched them all had a card saying nothing had ever come through.

**Not done.** The first payment of an online membership, if Stripe delivers it before the checkout that names the membership and it looks like a gift already here, starts the membership only when the question is answered. A backfill over 400 pages still marks the history as read. In the people-and-gifts import, a soft credit or tribute on a row that becomes a question is not kept on it. Givebutter's and Zeffy's refunded-amount and contact fields are not confirmed against a live account (docs/needs-jonathan/CONNECT-5.md).
