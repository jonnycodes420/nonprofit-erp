# FIX-93 · For the fleet

**The rule, said once:** money that arrives online lands on a person she can see, even when someone with that email is in
Trash.

Use org_stagewalk. Each of these writes.

- **FIX-93-F1** · Put a donor in Trash. Give $20 on a giving page with their email. The gift shows in Donors, Finance and Reports within a minute, on a live person. The person in Trash is still in Trash.
- **FIX-93-F2** · Same with a monthly gift. Recurring shows 1 running and you can cancel it.
- **FIX-93-F3** · The new person's page, and Home, say someone with this email is in Trash and offer to bring them back and merge. Press it: the Merge screen opens on the two of them.
- **FIX-93-F4** · On the Stripe card, open the deleted-people line. It lists the gifts: who, how much, when, one time or monthly. Its foot is the number in the line. Only gifts that arrived after their person was in the Trash are called out.
- **FIX-93-F5** · When QuickBooks needs signing in again, Connections, Home and Finance all say so, with Reconnect as the step, and Connections counts it as needing you.

- **FIX-93-F6** · Mark a donor Do not email (no screen does it yet: import a file of one row with their email and a Do not email column marked Yes), put them in Trash, then give $20 with their email. The new person is marked Do not email too, and their timeline says why.

**Off the happy path.** Move a donor with a running plan to the Trash: the confirm says what they give and that their card
will keep being charged, and Move to Trash stays off until you stop the plan. Undo a posting whose person has gone to the
Trash since: it says the gift isn't under Waiting to post and who to bring back.

**What could have broken nearby:** a first gift from a brand-new donor, a card that fails on a monthly plan, the reconnect link
in a lapsed plan's email, the Merge screen from More on a profile, the bulk Trash on Donors.
