# QBO-2 · every kind of money reaches QuickBooks once, or says why it waits

**Why.** The sync sent gifts. A ticket went in whole as a donation, a refund never went, a payout's deposit was whatever the gifts came to and not what the bank showed, and nobody had run any of it against Intuit.

**"Not available yet" had two causes.** The founder's switch was off for the walk org, and staging's redirect address said `/oauth/quickbooks/` where the server only knew `intuit`, so finishing the sign-in answered 404. `providerKeyOf` reads either name. Planted back: 6 red.

**A refund leaves no trace on the gift.** Stripe's refund lowers the gift or deletes it. `gift_refund_facts` keeps what was given back, in the same transaction, less what is already on file, so a redelivered event adds nothing. A refund taken off before the gift went is kept on the sync row (`netted_refunds`) and never sent later. A refund is cut over the lines its gift was sent on, by what is still on each, so the last part leaves every line at nothing.

**A void sends nothing.** Steward doesn't delete from anybody's books. It names the entry and links to it until somebody says it is done.

**A payout is read, not added up.** Stripe says what was in it. The deposit is its lines, and when they don't come to the bank amount the payout is held with the difference. Inventing a rounding line was the alternative, and it would have hidden real money.

**What the new suite found in this build's own draft.** The gift part of a ticket landed on the ticket account. The QuickBooks read took Steward's own refund receipt for a new refund and would have refunded the gift twice. The morning card left out refunds that weren't on a gift row.

**Core can't name another product's tables.** What a gift bought is asked through `server/core/incomeKinds.js`, where events, memberships, auctions and matching pledges each answer for themselves.

**Not done.** PayPal and Square payouts can't be read with the access Steward has, so those deposits are still the gifts somebody put on one payout, less fees. A register sale waits in deposit mode.
