# QBO-2 · For the fleet

**The rule, said once:** every kind of money Steward records reaches QuickBooks exactly once, in the account its mapping names, or sits in Pending with the sentence saying why.

- **QBO-2-F1** · Walk org → Settings → Connections → QuickBooks shows Connected to the sandbox company, with its mapping, the last check time, and no "Not available yet".
- **QBO-2-F2** · Finance → QuickBooks this morning shows Agree, In QuickBooks not in Steward, and In Steward not in QuickBooks, each opening rows that add to it. **Check now** refreshes the time.
- **QBO-2-F3** · Make a $25 gift, a ticket sale and a membership in the walk org, then Sync: the preview lists each with its account and the total. Send, then Sync again: nothing new is listed. **Needs a write.**
- **QBO-2-F4** · Refund the $25 gift: the next Sync lists one refund for $25. Void the ticket: Pending says to void it in QuickBooks too, with the link. **Needs a write.**
- **QBO-2-F5** · A Stripe payout in deposit mode shows one deposit whose lines and fee add to the bank amount.
- **QBO-2-F6** · Help on "what does QuickBooks do" matches what the screens do.

Until somebody signs the walk org in to the sandbox (docs/needs-jonathan/QBO-2.md), F1 to F5 read as **waiting on the sign-in**, not as FAIL. F1's Connect button must still open Intuit's page.

**Surfaces changed:**
- **Settings → Connections → QuickBooks:** the mapping has **Sales** and **Kinds of gift**, and a location where the company has them. Pending also lists refunds to send, sales at the register, and what to void in QuickBooks.
- **The list before a send:** refunds are minus money, a ticket shows its gift part and its value apart, and a payout that doesn't add up is held with the difference.
- **Finance → QuickBooks this morning:** refunds not sent yet are under In Steward, not in QuickBooks; Send takes them too.
- **Help:** the QuickBooks lines of "Connect your other tools".

**Clicks to try for the next three nights:**
1. **(Needs a write: org_stagewalk.)** Night one: F3, then F4. Right: each thing is in QuickBooks once, and the totals on the list are what was sent.
2. Night two: switch the mapping to one deposit per payout and Sync all. Right: one deposit per Stripe payout, its lines adding to the bank amount. **(Needs a write.)**
3. **Off the happy path**, night three: take the account off "Event tickets", sell a ticket, Sync all. Right: the ticket waits and says it is a sale with no account; the gifts around it still go. **(Needs a write.)**
4. Refund part of a ticket twice. Right: two refunds, together never more than the ticket. **(Needs a write.)**
5. Open every amount in Pending. Right: one row, the same amount.

**What could break nearby:** Finance's deposits and "deposited on" (a Stripe payout now fills it in when it is blank), the bookkeeper's file, Xero (untouched, still off), Stripe refunds and disputes (they now leave a note of what was given back).
