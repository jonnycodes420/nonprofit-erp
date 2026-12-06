# ATLAS-18 · Atlas's figures foot to the screens however a director words the question, and every figure opens its rows

6 Dec 2026. Class 1 (one number, computed once). A change, not a move. Every item was reproduced first on staging
(8785f1e) with real clicks in the Atlas panel as the walker, then locally with AI off and with a stand-in model.

- **The lifetime total ($180,700.70 against $180,670.70).** Not a cache. The words went to the model's read and on to
  Ask's query plan, whose gifts entity sums `money.js GIFT` rows: gifts above zero. The walk org has a −$30 partial
  refund row; every screen nets it (Finance's All gifts on file, Reports' All time, Lifetime), the plan never did,
  and its "290 gifts" happened to match because a refund row is not a gift. The brief's "+$30 edit" was this refund.
  `server/atlas/lifetimeTotal.js` reads `shared/numbers/allGifts.js`, the one function Finance and Reports read,
  on every ask, and the answer carries `sources.raised = gifts-all`, so Tell me more opens the gifts (moreRows).
- **A date is the period.** `shared/atlasDates.js periodOf` read months, quarters and years but no day or week, so
  "on December 5" was no period (lifetime) and "today" fell out of orgTotal to Ask's fiscal year. periodOf now reads
  today, yesterday, this week (Monday to today), last week and a single date (the last one on or before today);
  orgTotal reads them, and a time it can't read is said back ("I couldn't read … so I won't answer with a different
  period"), never a bigger period in silence. "This year" alone still goes to Ask (fiscal, said).
- **Thresholds and rankings.** No reader: Ask's filter read "in their lifetime" as an event's name ("in Their
  Lifetime"), counted gift rows for "at least", and ranking words fell to the Everyone/Donors counts.
  `server/atlas/donorRank.js` calls the Donors page's own Lifetime filter (`GET /donors?where=…lifetime gte`, one row
  per person; "more than" is gte one cent above) and Lifetime sort, says the filter in words, and ranks by lifetime
  unless a period is named. "Single gift" words leave it to the other readers.
- **Short names and families.** `DM.parseName("Fenwick Holdings, Inc.")` is Last, First (first "inc"), so one word
  matched nothing. `shortName.orgShort` matches an organisation by the first word of its key (orgNames.js). On the
  action path a step whose name the read left empty fell back to the page's record; "the Smiths" in her words is now
  the name, and a family no one carries is "No one named Smith is on file". "Show me the Smiths" is read in code.
- **Briefings and parts.** A topic ("our fundraising", "our donors") narrows the briefing to its facets instead of
  being read as a person; a question in three parts or "in one answer" needs no question word; "December total" is a
  money facet over that month. `compareTwo.js` walks the conversation (as listBack does) for the two latest figure
  answers and states both and the difference; nothing is counted again.
- **Recurring trouble.** `recurringTrouble.js` reads Recurring giving's roster as her; a plan whose `displayStatus`
  is past_due (a failed card, or an offline plan more than seven days behind, offlinePlans.planState) is listed.

No existing row carries a wrong state: every item was a read. Tests: tests/atlas16-every-path.test.js §6 and §2
(15 checks red on main), tests/fleet/W-1206-Atlas-01..06 (17 checks red on main).
