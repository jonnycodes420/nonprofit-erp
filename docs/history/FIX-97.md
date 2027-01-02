# FIX-97 · Steward can count the gifts that were never finished (2026-12-28)

This is the first of three PRs, item 4 of the brief. The other two change how a gift is saved and finished; this one only reads.

**Why.** A gift's row is saved first. Its ledger line, its timeline line, the pledge it pays, its receipt, its ticket or its membership
come after, one at a time. A stop in between keeps the gift and loses the rest, and nothing goes back for it: saving again or a second
Stripe delivery finds the gift and stops there. Nobody could say which gifts this had already happened to.

**What.** `scripts/ops/fix97-unfinished-gifts-readonly.js` lists eight kinds, by organization.

1. **Who owes a ledger line** is Waiting to post's own read (`waitingGifts`), less what `recordGift` is told not to post: a source's first
   read, a location added later, what a look back found, a first read's "Two gifts" answer, a refund of a gift that isn't on the books.
2. **An open pledge** is listed when the gifts that name it cover it, and when a gift that lost everything would have paid its oldest
   unpaid installment (the match `recordGift` makes). The second is the one a reminder can still go out for, so it says so.
3. **Tickets and memberships** are known only from the words on the gift, so the list says it can miss some. FIX-107 needs these three.
4. **One transaction, `REPEATABLE READ READ ONLY`.** Postgres refuses a write, and all eight groups are read from the same moment. A session
   setting passed at connect, which older scripts use, isn't kept by every connection pooler.

**There is no `--apply`.** Undoing a posting deletes the ledger row and leaves no mark on the gift, so the list can't tell a lost line from
one a person took out.

**Checked.** The server was stopped right after the save on a private database (`JOBS_TEST_CRASH_AFTER_OUTBOX=1`): a plain, a pledge, a split
and an online gift, and one ledger write made to fail. The list named each. `tests/lib/fix97Checks.js`, run by `script-guards`, plants one of
every kind and the look-alikes beside them; it was red before the script existed, and red again for each planted fault.

## PR B · A gift, its line in the books and its line on the timeline are saved together (2026-12-28)

PR A, above, only counts. PR C has the queue finish what follows a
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

**Joined with main again (2027-01-02, after the giving rush and 200 other changes).** Three files were chosen by hand.
`server/boot/helpers-1.js`: the one statement stays, and four newer rules run on top of it. A gift whose fund is merged at that
moment follows it, with its books line, so the statement now says which fund the line went to, the default one included
(FIX-170). On a bank slip a refused line stops the whole deposit, so there the gift is never saved without it (FIX-255).
A gift typed for somebody erased is refused, once, and not tried again with less (FIX-283). The line that is tried once more
uses the same writer as an import's stopped gift (FIX-163). `server/webhooks/stripe/disputes.js`: a dispute won back is still one
statement, then the gift joins the merges that happened while it was gone. `server/boot/steps-4.js`: a list of names. Three checks were added for
the join (38 now): with the deposit's rule taken out 2 are red, and with the default fund's line not followed 1 is. `tests/fix163-import-stop.test.js`
stopped the worker at the timeline line to have a gift saved and none of its later steps; that line is saved with the gift now, so
it stops at the next write, the one that makes the person a donor.
