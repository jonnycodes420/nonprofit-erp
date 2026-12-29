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
