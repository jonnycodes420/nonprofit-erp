# FIX-63 · a giant gift always asks, a grant ask saves what was typed, Atlas never blames the data for its own budget, a merge keeps one copy of one gift, and the thank-you list starts with today

**Why.** The fleet's walk of 16 and 17 December, six findings, four of them money a person would read wrong.

1. **One giant gift switched the guard off.** HONEST-16 set the line at ten times the largest recent gift, and only asked of a
   gift larger than any on file. A single confirmed $1,000,000 therefore let $9,999,999 through. The line is now ten times
   the 95th percentile of three years' gifts, which a lone giant does not move, and nothing on file exempts a gift. With fewer
   than 20 gifts that percentile is the largest gift, so the largest is left out. CI's small orgs
   (a usual large gift of $75, a line of $750) then asked about ordinary gifts, so the line is never below $25,000. Reading all of it in one statement
   mattered: the first version added two round trips to every gift.
2. **$124 saved as $120.** The field was a number box, and the mouse wheel over it stepped the value after it was typed. Every
   number box now ignores the wheel (`client/src/lib/numberWheel.js`). The route also read "1,240" as nothing; it uses the
   one amount reader now.
3. **Two budgets, three sentences.** Atlas counted calls, briefings counted tokens, and a refusal was told as "Steward doesn't
   have that". `server/org/aiBudget.js` is the one budget and the one sentence. The panel shows what is left before asking.
4. **A merge moved both copies.** It was right about rows and wrong about money. `shared/numbers/sameGifts.js` finds the pairs,
   the compare screen asks, and a door with no compare screen refuses and says where to go. The audit row existed all along, as
   entity "data health" with no person on it, so no search could find it.
5. **The list was sorted by size.** A draft for a 2016 gift sat above this week's. Ready now means dated since the
   organization's start.
6. **$233.00 was 14 gifts of 14 erased people.** Finance keeps them in the books and Donors has no row for them. Both are right, so
   both name the amount and open its rows.

**Learned.** Home's first look grew 16 KB in CI from two small files: they made Home ready a quarter second later, past the
heading font. The old-drafts section now loads only when there are old drafts.

**Learned.** The first merge code reached straight into receipts, the ledger and drafts, and the product map refused it. A merge
is Core's, so each product registers its own part (`server/donors/mergeParts.js`): Money's is the receipt and the ledger line,
Outreach's is the drafts. The next product that keeps something per gift adds its part there.
