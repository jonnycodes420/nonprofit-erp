# FIX-75 · One gift once, one thank-you, the Brand kit signs

**Why.** The fleet on staging (20 to 21 Dec 2026): F8 Duplicate Person's three records were back to three drafts ($340 thanked
for $140) and gone from Data health; the same $100 check typed onto a second record saved without a question; every draft was
signed "Walk Account" for "Staging walk (made-up people)" though the Brand kit named Rowena Hartsfield of Alderwick Woods Trust;
/health read reconciliation.unclean with orphan gifts; /book offered New Year's Day; and Atlas listed the top 50 by name with the
Top 100 turned off.

1. **One person, one thank-you.** F8 dropped out of Data health because all three pairs were answered "Not a duplicate" on
   20 Dec at 16:53 UTC, three undismiss then three dismiss POSTs inside 150 ms: the shape of SamePerson's "They are different
   people" button pressed by an automated check. That answer also released FIX-73's hold, so three drafts came back. An answer
   given before the shared gift was in front of her no longer covers a pair that holds the same gift (amount, day, method):
   `shared/numbers/sameThanks.js` (LOOKALIKE reads `SAME_GIFT_ON_BOTH`), and Data health lists the pair as "same name, and both
   hold the same $100 check gift" (`routes/dataHealth.js` sameGiftPairs, `server/dataHealth/dataHealth.js`). A dismissal made with
   the gift on both records also writes a `pair_gift` answer, which is kept. The draft opens with "This may be the same person as
   … Merge first?", Merge first, and Send waits behind "Send anyway".
2. **The exact copy is asked.** The on-file question (FIX-73) matched a hand gift only on the very same record, and only when the
   form asked. `server/donors/giftOnFile.js` askExactCopy: the same amount, day and method on this record or one of the same
   name, asked by every hand door through `giftAsks.js` whatever the form sent, and written only with `secondGift` ("It's a
   second gift"). The words: "Same gift? You recorded $100 by check on Dec 17."
3. **The Brand kit signs.** Two causes: a draft's words carry the org's name of the day it was written (383 of 406 open drafts on
   staging named the old one), and the queue signed each draft with whoever opened it (POLISH-2, FIX-57's person-first rule).
   `server/drafts/signedBy.js` reads the signer, title and the donor-facing name once per read and restates every draft when it
   is drawn (thank-yous, milestone and Atlas drafts through `render.js`, the review list, templates' signature blocks). Former
   names come from `orgs.former_names`, kept by a trigger on every rename (DDL `2026-12-21-fix75.js`), and from the closing line
   of drafts written before it existed. `shared/brandKit.js` senderSignature is Brand only now: a rule reversal, and fix37 §9 and
   sends1 §2 changed with it. With no signer the editor says "No signer set. Add one in Brand kit." and Send waits.
4. **Staging's money check.** Eight `refunded_charge_with_live_gift` orphans, every one a walker test gift refunded through
   Steward's own Refund: the refund is a negative row linked by refund_of (MONEY-4), and the guard read only the gift. It reads
   the gift's net (`NET_AMOUNT`) now. No row was changed; the same cause on prod clears when prod moves.
5. **/book.** `shared/noCallDays.js` is the one list (federal holidays, observed, for this year and next, plus the blocked days);
   `calendlyTimes.js` drops those slots for every week, says why, and refuses a booking on one.
6. **Top 100 off.** The model agent answered "top 100" and "top 50" before the off check ran. `top100Atlas.offFor` runs first in
   `/atlas` and the Ask box for anything naming the Top 100 and any ranked list of 50 or more (Jonathan: big lists only).
