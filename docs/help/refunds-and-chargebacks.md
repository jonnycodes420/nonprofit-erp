---
slug: refunds-and-chargebacks
aliases: undo-a-refund, refunds, undo-refund
title: Refunds and chargebacks
route: /donors
summary: Record a refund on a gift, undo one recorded by mistake, and what Steward does when a card gift is disputed (a chargeback).
---
## What a refund does
A refund is money that went back to the donor. Steward keeps the gift as it was and adds a refund row under it, with a minus amount. Totals take the refund off. The gift stops counting as a gift only when all of it is refunded. Its receipt is voided, and a new one is made for what is left, if anything is.

## Record a refund
1. Open the person's record, then the Giving tab.
2. On the gift's row, click "Refund".
3. Type the amount (the whole of what is left, or part), the day, and why.
4. Click to record it. For a card gift through Stripe, Steward asks once more, naming the amount, and then the money goes back to the card in Stripe too.

## Undo a refund
1. Open the person's record, then the Giving tab.
2. On the refund row, the one with the minus amount, click "Undo refund".
3. Say why it is being undone, then click "Undo refund".
4. The refund row goes and the gift counts again. Its receipt comes back as it was, unless a receipt for this gift already went to the donor since the refund.

A refund can be undone for 30 days after it was recorded. A refund that went back to a card through Stripe can't be undone from Steward, because the money already left; the row says so. To correct it, record a new gift.

## Chargebacks (disputes)
When a donor's bank disputes a card gift, Stripe tells Steward. The gift is flagged as disputed and a task is made for your team, but nothing is taken off yet, because the money is only held while the bank decides. If the dispute is lost, the gift comes off the same way a full refund does and its receipt is voided. If it is won, the flag clears and the gift stays.

## What Steward doesn't do here
Steward doesn't answer a dispute for you: evidence goes to the bank through your Stripe account. It doesn't email the donor about a refund on its own.
