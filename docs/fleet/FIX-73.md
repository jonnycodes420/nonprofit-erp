- **FIX-73-F1** · Three records of one person (same name, no email) with the same $100 gift: one draft per gift in the queue, the draft says the look-alikes exist and links to the merge, and sending everything thanks $140, not $340.
- **FIX-73-F2** · Mark a made-up person do not contact: no drafted send in Next move (a note and a task are offered), no queue draft, journeys disabled with the reason, and bulk Add to journey and Start a mailing say how many they skipped.
- **FIX-73-F3** · Add to journey with the organization's email off and no mailbox: both dialogs say nothing will send until one is connected.
- **FIX-73-F4** · Hand-type a copy of a Stripe gift and of a check gift, up to 7 days apart: both ask "Same gift?" and name the source. Cancel saves nothing.
- **FIX-73-F5** · Import fleet-w220-softcredit.csv: the preview says "1 soft credit has no gift to credit. It wasn't added." and no money lands.
- **FIX-73-F6** · The event header, the Tax Receipts badge and the Giving pages count each match the rows under them.

# FIX-73 · For the fleet

**The rule, said once:** one gift is thanked once, a do-not-contact person is never offered a send, and money that comes in is
never counted twice.

**Which checks write.** F2, F4 and F5 write: org_stagewalk only, with made-up people, and undo after. F1, F3 and F6 only read.

**The clicks**
- F1: Home > the thank-you card, and Donors > Acknowledgments. Read the line under the draft, then Compare and merge (look,
  don't press Merge on somebody else's fixture). "They are different people" gives each record its own draft back.
- F2: a person > Edit > Do not contact. Then Next move, the Journeys card on the right, More at the top (the sends are grey).
  Donors > tick two people, one marked > Add to journey. A report > Start a mailing: the answer says "Skipped 1 marked do not contact".
- F3: the same two Add-to-journey dialogs. Then compare with Journeys and Settings > Automatic email: the same story in all four.
- F4: a person with a Stripe gift > Giving > Add gift, the same amount five days later. The question names Stripe.
- F5: Donors > Import & tools. The line is on the check page, before anything is saved.
- F6: an event whose day is ahead with somebody marked in: "Marked in early", not "Came". Settings > Tax Receipts with email
  off: "Off: email is off". Fundraising > Giving pages: the tab's number is the cards you can count, the donation form included.

**Three nights**
1. The happy path above.
2. Off it: two people with one name and two different emails or addresses. They are two people, so each keeps a draft.
   A file with a soft_credit column naming somebody else: still a gift, with a credit.
3. Mark someone do not contact who already has a draft, then unmark them: the draft leaves the list and comes back.

**What could break nearby:** the thank-you count on Home, the Dashboard, Reports and Atlas (one rule, so they move together);
the year's deposit sheet, which keeps its own "Already on file" words; a monthly giver's next gift typed by hand within 7 days of
the last one, which now asks.
