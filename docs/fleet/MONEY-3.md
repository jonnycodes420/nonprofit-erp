# MONEY-3 · For the fleet

Every click below writes, so run it only in **org_stagewalk** as the walker, with made-up names. Run each item on three
nights. Each item lists its off-path clicks last. Nothing in this build sends mail. If an email reaches a donor address,
that is a FAIL.

## 1 · A declined card leaves a record

**Surfaces changed:**
- the giving page's Stripe webhook (`payment_intent.payment_failed`);
- the person's profile (Giving: the failed plan reads "Card declined, never started"; the timeline line);
- Tasks and the Home Thread (a task "Their card was declined on <date>. Reach out?");
- Recurring (status "Card declined, never started", a "declined" filter, "No charge: never started");
- Settings › Audit log (actor "Stripe (online)").

**Clicks:**
1. On the walker's giving page, give $10 Monthly with the card 4000 0000 0000 0002 (Stripe's generic decline).
   - The person exists.
   - Tasks shows one "Their card was declined on <today>. Reach out?" for them.
   - Recurring shows their plan as "Card declined, never started".
   - Home's and Reports' totals and the recurring headline do not move.
2. Same, One-time, as a person already on file. You get the same task on the existing person, a timeline line, and no plan.
3. Off-path checks:
   - Decline twice on one Checkout (retry the bad card before leaving Stripe). There is still one task, one plan and one person.
   - Decline, then pay on the same Checkout with 4242 4242 4242 4242. The task closes as "They gave after all", the plan
     moves to "Declined, then gave", and the gift counts once.
   - On the declined plan in Recurring, look for Pause, Resume and Cancel. None is offered. A direct call is refused with
     "This plan never started: the first card payment was declined, so there is nothing in Stripe to change. …"
   - Sign in as the officer. The task and the plan read the same.
   - Wait an hour after a decline. The task is still open: the unfinished-gift sweep does not void it.

**Needs:** the staging endpoint subscribed to `payment_intent.payment_failed` (the lead does this at re-check).

## 2 · A card refund's draft says why

**Surfaces changed:** Acknowledgments (a draft's line under its amount) and the profile rail's thank-you.

**Clicks:**
1. Give $25 by card, then refund $5 through Stripe before the thank-you goes.
   - The draft reads $20, with the line "Changed after a refund: $5 of the $25 gift was refunded on <date>, so this
     now thanks for $20."
   - A manual refund gives the same line.
2. Off-path checks:
   - A draft first written after the refund carries the same line.
   - A gift with no refund carries no line.

## 3 · Every netted figure is the same figure

**Surfaces changed:**
- Acknowledgments (header and list);
- Home (waiting to be thanked, the thank-you card);
- the Acknowledgment backlog report;
- the Reports Ask box;
- the profile rail's Connected card;
- the Type column for card gifts (Gift History, gift detail, export).

**Clicks:**
1. Record $30 and refund $12. The Acknowledgments header counts $18 for it, the same as its row.
2. Undo that refund. The header counts $30 again.
3. In Reports Ask, ask "What is the total of all gifts?" and "What is our lifetime giving?". They agree to the cent, and
   each figure opens rows that foot to it.
4. Give $25 by card and refund $5. The giving page card on the rail reads "$20 · 1 gift", equal to Lifetime. Click it:
   you see two rows.
5. Add a gift with method Card. Gift History says Type "Card".

Off-path: the report builder still lists a gift at the amount given, with its refund as its own row (by design). Note it
only if the two rows do not foot to the net.

## 4 · The giving page promises only what will happen

**Surfaces changed:**
- the giving page's email step and its bad-email message;
- the thank-you page (one-time, monthly, membership) and the one-tap thank-you;
- Home's setup checklist ("Turn on tax receipts");
- Settings › Tax Receipts.

**Clicks:**
1. With receipts off, open the giving page and continue to the email step: no receipt line. On `?donated=true` (one-time)
   the only receipt words are "Stripe will email you a receipt for the payment."; on a monthly thank-you (`&r=1`) there are
   none.
2. Home shows "Turn on tax receipts", with "Still needed: legal name, EIN and receipt address."
3. Off-path: in Settings, fill only the legal name.
   - Enable stays off, and the line names the EIN and the receipt address.
   - Then fill all three and enable. Reload the giving page after about 5 seconds: the receipt lines return, monthly
     included.
   - Disable again: they go.

## 5 · The online gift's audit row can be found

**Surfaces changed:**
- Settings › Audit log (search, "Gift from …" and its link, Only this person);
- the person's "Added a person to Steward (Stripe (online))" row;
- Finance › Recent postings.

**Clicks:**
1. Give $10 with card 4242. In the Audit log, search the donor's last name. You see "Recorded a $10 gift (Stripe
   (online), Stripe payment pi_…)" and "Added a person to Steward (Stripe (online))".
2. Click "Gift from …". It opens the donor's profile on that gift.
3. Search the `pi_…` id. You get the same row.
4. Off-path: in Finance › Recent postings, Undo "1 gift, $10".
   - It reads "Undone <date>" with no Undo.
   - A second tab opened before the Undo shows "Undone" after a refresh.
   - The officer gets 403 on the Audit log (owners and admins only).

## 6 · A thank-you's task and draft move together

**Surfaces changed:**
- the Tasks tick, Home Thread Done and Calendar Done on a thank step;
- deleting a gift (its draft and its step);
- marking a person deceased (drafts, Automatic emails, Next move, the journey picker).

**Clicks:**
1. Tick "Send thank-you note". It asks "Was <name> thanked?" and offers Yes, No thank-you needed and Cancel.
   - Yes thanks the gift and clears the draft.
   - No thank-you needed clears the draft only.
   - Cancel leaves both open.
   - Undo from the toast puts both back.
2. On Home Thread, press Done on a thank step, then reopen it. Do the same from the Calendar.
3. Record a pledge payment and a plain gift on the same day, then delete the payment.
   - The draft keeps the remaining gift, drops the deleted one, and says why.
   - The step stays.
   - Undo restores both.
   - Delete a lone gift: its draft goes.
4. Mark a person deceased while their automatic emails are set to Always.
   - Their drafts leave the queue.
   - Automatic emails read Never.
   - Next move reads "Marked deceased: Steward suggests no thank-you…".
   - The rail offers no journey.
   - "Undo: they're not deceased" restores all of it.
5. Off-path: mark one of a couple who share an email address deceased. The living partner's automatic emails stay as
   they were; every send to the deceased person is still refused.

## What could break nearby

- Ask's amount filters ("gifts over $100") now compare the net amount.
- Atlas thank-you answers and Home's thank-you card read net totals.
- Bulk Done on thank tasks now thanks the gifts without asking.
- The checklist count on Home grows by one (the receipts step).
- The audit log CSV and a donor's History tab read the same audit query.
- Recurring retention and the portal leave out declined plans.

## Checks that need a write (org_stagewalk only)

Everything above. The repair scripts in `docs/needs-jonathan/MONEY-3.md` are Jonathan's to run, and their dry runs read
only.
