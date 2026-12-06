# ATLAS-18 · For the fleet

**Surfaces changed:** the Atlas panel's answers to: the org's lifetime total ("all time", "ever") and Tell me more
after it; a total for a day or a week ("today", "yesterday", "on December 5", "this week", "last week"), for the org
and for one person; donors over, above, more than or at least an amount (lifetime); top-N and "rank our donors"
rankings; a short organisation name in an action ("Thank Fenwick for me."); "Show me the <Surname>s"; a briefing on a
topic ("Brief me on our fundraising", "a briefing on our donors"); a question in parts with no question word; "Which
was better and by how much?"; "Is anything wrong with our recurring giving?".

**Clicks to try for the next three nights** (walker in org_stagewalk unless marked):
1. **(Read only.)** Open Atlas, ask "What is our lifetime total giving, all time?". Right: the same dollars and gift
   count as Finance's All gifts on file (and Reports' All time). Press Tell me more: "Behind that $…" with the givers,
   the same dollars. Ask it three times: the same every time.
2. **(Read only.)** "How much did Fenwick Holdings give on December 5?": $150 in 6 gifts, each listed, then the
   Lifetime. "How much did we raise today?": today's gifts (or "Nothing was raised today"), never the fiscal year.
   "How much did we raise this week?": Monday to today, the dates said. **Off the path:** "How much did we raise on
   the twelfth of never?": "I couldn't read … as dates", no dollar figure.
3. **(Read only.)** "Which donors gave more than $1,000 in their lifetime?", the same at $100, "Which donors gave at
   least $1,000?" and "Which donors gave over $2,000?". Right: "N people have lifetime giving over $1,000" (or "of
   $1,000 or more"), N the count the Donors page shows filtered by Lifetime ≥ that amount, each person once; over
   $2,000 includes the person at $2,825 lifetime. "List our top 5 donors by lifetime giving.", "Rank our donors by
   lifetime giving, top 5." and "Who are our top 5 donors?": the first five rows of the Donors page sorted by
   Lifetime. "Who are our top 5 donors this fiscal year?" still ranks the fiscal year.
4. **(Read only.)** Open Fenwick Holdings, Inc.'s record, open Atlas, ask "Show me the Smiths.". Right: "No one named
   Smith is on file", and nothing about Fenwick. "Thank Fenwick for me." (AI on): a thank-you for Fenwick Holdings,
   Inc. (or "Which Fenwick?" if two records start with Fenwick), never "couldn't find Fenwick". Discard the draft.
5. **(Read only.)** "Brief me on our fundraising": money this month and this fiscal year, goal, recurring, lapsed.
   "Give me a briefing on our donors": donors, lapsed, thank-yous, recurring. "Donor count, December total, overdue
   count in one answer": three lines, each its screen's. Then "How much did we raise in October?", "And in
   November?", "Which was better and by how much?": both figures and the difference, which subtracts.
6. **(Needs a write: org_stagewalk.)** "Is anything wrong with our recurring giving?": the plans Recurring giving
   marks Past due, by name, or "Nothing needs attention". Then record the missing payment on one past-due offline
   plan and ask again: that plan leaves the list. **Undo** the payment (delete the gift): it comes back.
7. **Officer (needs the officer sign-in).** Items 1 to 5 as the officer: the same figures; a person outside a
   portfolio user's people is not listed.

**What could have broken nearby:** Atlas's month and fiscal-year totals (orgTotal.js), a person's period total
("How much did Ada give in March?", grounded.js), "Who is our biggest donor?" (biggestDonor.js, read before the new
ranking reader), briefings without a topic, "Brief me on <a person>", "list them" / "tell me more" after any total,
the Donors page's Lifetime filter.
