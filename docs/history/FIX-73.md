# FIX-73 · One gift, one thank-you

**Why.** The fleet's walk of 19 to 20 Dec 2026: three records of one person put three drafts in the queue, $340 of thanks for $140
of gifts; a person marked do not contact was still offered a drafted send; a hand-typed copy of a Stripe gift saved without a
question; a lone soft credit landed as $45; three headers disagreed with their own rows.

1. **One draft per gift.** Two causes. A draft was looked for by its first gift only, so a gift folded into a day's draft could get
   a second. And nothing compared records: merge had worked, and was undone by the tester, which rightly left three people. A draft
   whose every gift is a copy on a look-alike record is now held (`shared/numbers/sameThanks.js`), inside the one rule every list and
   count reads (`thankBacklog.js` OPEN_DRAFT). Nothing is written, so a merge or "They are different people" settles it.
2. **Do not contact is enforced like deceased:** in the queue's rule, Next move, journeys, thank-you tasks, care steps, sponsor
   thanks and Start a mailing. Setting the mark also closes the gift's open "Send thank-you note" step and task
   (`server/donors/doNotContact.js`), and taking it off opens them again: the profile said both "suggests no thank-you" and
   "Next step: Send thank-you note".
3. **What a journey will send** is one sentence (`server/outreach/journeySendState.js`) read from the org's mail switch, the steps
   set to send themselves, the pause, the time zone, the address and the mailboxes. Both dialogs had it written in by hand.
4. **The gift form's question** looked at 2 days for a gift from a source and the same day for one typed by hand. It is 7 days for
   both, and it names the source.
5. **A row that credits its own person** is a soft credit. The credit to the giver was dropped and the money kept. The 30 Nov code
   did the same: that day's file was a row typed "soft credit", which was and is set aside. Nothing regressed.
6. **Headers:** somebody marked in before the event's day is "Marked in early"; the Tax Receipts badge reads the org's mail switch;
   the Giving pages number counts the cards.

**Worth keeping.** The first version of the look-alike rule took 36 seconds at 60,000 gifts, on a number Home shows, and every check
on a small org was green. It also held nothing at all: a NULL in a row comparison makes the whole answer unknown. A rule added
to a count that every screen reads is timed at size before it is trusted.
