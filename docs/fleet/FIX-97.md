# FIX-97 · For the fleet

**The rule, said once:** a gift, its line in the books and its line on the timeline are saved together, once each.

Use org_stagewalk. The fleet can't crash the server, so the test suite proves that part. These catch anything that broke on
the normal path. Walk F1, F2, F4 and F6 the day PR B reaches staging, and all seven the day PR C does.

- **FIX-97-F1** · Record a $40 check. It shows once on the donor, once on the timeline and once in Finance, straight away. "Waiting to post" doesn't grow.
- **FIX-97-F2** · Press Save twice, fast, on a $41 gift. One gift, one line in Finance, one line on the timeline.
- **FIX-97-F3** · Make a $100 pledge and record $100 against it. The pledge says paid, with nothing owed, and no question about an extra gift.
- **FIX-97-F4** · Record $150 against a $100 pledge and choose the extra gift. The pledge is paid and there is one extra gift of $50. Finance shows $150 in all.
- **FIX-97-F5** · Split a $90 gift across two funds and give a second person soft credit. Both funds and the credit show, and the total is still $90.
- **FIX-97-F6** · Give $20 on a giving page. The gift, its line in Finance and its receipt each appear once.
- **FIX-97-F7** · Tick "already thanked" on a new gift. No thank-you draft appears for it.

**What could have broken nearby:** Post to the books and its Undo, a gift in an organization that posts through its accounting
system, a gift logged with a conversation, a gift from a connection, a dispute won back.
