# CONNECT-5 · Every way money comes in keeps the same three promises

## For the fleet

**Surfaces changed**
- Settings → Connections: every card says **Not set up**, **Set up, nothing has moved yet** (or **nothing moving now**) with the missing step, or **Moving** with its last count and time. Every card that holds a connection has **Disconnect**.
- QuickBooks and Xero are always listed: a card, or "not available yet".
- **What PayPal will bring in** (and Givebutter, Zeffy, Stripe, Square): a box, "N of these look like gifts you already logged by hand", with **Match them all**.
- The **Same gift?** list on a source, on Statement imports and on Stripe: **Match them all (N)** where there are several.
- **Record a gift**: "This looks like the $3,000 that came in from PayPal on Dec 10", with **Open that gift** and **Save anyway**.
- Importing a file of gifts: a row that looks like a gift already here is set aside with a question.
- A gift given back at the provider shows a refund on the person's Giving tab.

**Clicks to try for the next three nights** (all **need a write**: org_stagewalk only, never Harborlight). Report "blocked: no sandbox account" where docs/needs-jonathan/CONNECT-5.md still waits.
1. Settings → Connections. Compare the header's counts with the cards. A card that says Moving with no brass note is one the header counts as moving.
2. Import a small file of gifts. Then open **Record a gift** for one of those people, same amount, a day later. It asks. **Open that gift** goes to it. **Go back** writes nothing. **Save anyway** adds one.
3. Type a gift, then import a file holding the same person and amount, dated a day apart. The preview says it looks like the same gift. After the import there is one gift and one question under Statement imports. Answer **Two gifts**: one more gift. Undo the import: that gift goes, the typed one stays.
4. Off the happy path: do step 3 with a different amount and undo the import before answering. The question is gone. (Import step 3's own file again and it isn't asked about: Steward keeps the Two gifts answer for that row and brings it in.)
5. With any source connected that holds payments you typed: **See what will come in** → **Match them all** → **See each one** → tick **Two gifts** on one → **Import**. The sentence's numbers match the window's, and no question is left.
6. **Disconnect** a source. The gift count on Donors does not move. Connect it again: nothing comes in twice.
7. Type a $25 gift for a person, then give $25 on the org's own giving page with that person's email (test card). The donor's page says the gift was received. Donors still shows one gift. Settings → Connections → Stripe has **Same gift?** with it. **Same gift** keeps the typed gift and its note, now with the page's payment on it.
8. Off the happy path: do step 7 again and refund the payment in Stripe's test dashboard before answering. The question says it was given back. **Two gifts** then adds nothing.
9. As the officer (staff): the cards read the same, and the answers and Disconnect are off.

**What could have broken nearby**
- The donation webhook: a ticket, a membership, an auction win and a first-time donor still become a gift at once.
- "Gifts started, not finished" and the hourly Stripe check both know about a payment that is waiting for an answer.
- Finance's QuickBooks line, Home's connection lines and setup's connection steps read the same card.
- The two older import doors and the spreadsheet reader now set rows aside; the totals at the end of an import should still add up to the file.
- Refunds recorded by hand (Record a refund, Undo refund, the reissued receipt) share their code with a provider's refund.
