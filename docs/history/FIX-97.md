# FIX-97 · A gift, its line in the books and its line on the timeline are saved together (2026-12-28)

This is PR B of three. PR A lists gifts already missing from the books (read only). PR C has the queue finish what follows a
gift (pledge, split, soft credit, thank-you) when the server stops in between.

**Why.** `recordGift` saved the gift and its event in one statement, then wrote the ledger line, then the timeline line. A
server that stopped in between left a gift Finance never heard of, and a ledger write that failed once was a line in the log.

1. **One statement.** The gift, its event, its signal, its ledger line and its timeline line go in together. The ledger line
   looks up the posting setting, the account, the default fund and the person's name inside the statement. A read before it
   would make gifts of the same amount wait longer at FIX-139's gate: at production's distance from the database (17 ms),
   eight donations and a Save took 2.1 s at worst on main, 2.9 s with the reads first, and about 2.0 s this way.
2. **The books never cost anybody a gift.** When Postgres refuses a line, the gift is saved without it, then the line is
   tried once more. What still can't be written is noted on the event (`ledgerOwed`, `timelineOwed`) for PR C, and waits
   under Waiting to post. Inside an open transaction the try sits behind a savepoint. After a lost connection nothing is
   sent again.
3. **A dispute won back** brings the gift back with its ledger line in one statement (`putGiftBack`). Before, a stop in
   between lost the line for good, because Stripe's second message finds the gift and stops. It now also keeps to the
   organization's posting setting: one that turned posting off gets no line. It used to get one.

**Proven able to fail** (`tests/fix97-gift-finishes.test.js`, 35 checks). On main's code 22 were red: nine lines missing
after a stop (section 1), the line refused once, the owed note and the open transaction (2), the owed notes (3), the lines
after a lost connection (4), and both checks of a dispute won back (5). With parts of the new code taken out: never saving again
without the line, 9 red. Saving again after any error, 1 red (4). No savepoint, 1 red (2). The owed line not written, 5 red.
The posting setting ignored, 1 red (3).
The owed line written without looking for the gift, 1 red (3): deleted in that moment, it left a line with no gift.

**Left as it was.** An edit is still two writes: after a stop between them, saving again repairs the amount and not the fund.
A gift logged with a conversation is saved before its conversation. A dispute won back whose server stops right after the
gift returns doesn't finish the receipt and the totals. Recording a pledge payment again after a stop still answers that it's
an extra gift: that is PR C.
