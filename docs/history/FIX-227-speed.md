# FIX-227, after the merge: one fund's reports read only their dates

- `reports-speed2` §2 (one fund's Giving summary, 1,500 ms) went red on three pull requests at 1.6 to 1.9 s. It was not chance: `GIFT_FUND_ROWS` reads the gift a second time, and looking a refund's lines up by the gift it refunds let Postgres match every gift the organization ever had before it looked at the dates, fourteen times a page.
- It did not show on a scratch database because that sorted text in C order. GitHub's sorts in en_US, and the same page took 1,100 ms instead of 410. **Time reports on a database made with `LC_COLLATE 'en_US.utf8'`.**
- `GIFT_FUND_JOIN` gives the same rows from the gift the caller already has. Compared row by row with `GIFT_FUND_ROWS` on 1.28 million rows, 20,000 of them parts of refunds: no difference.
- Tried and dropped: looking the lines up gift by gift. Quicker for one year, 2 s slower for a two-year report on 110,000 gifts.
- The seven book lines `org_rs2long` left behind were the suite's own: it deleted its gifts straight from the table and not their book lines, so a second run found the first one's. No route does that.

## Right after a very large posting

- Finance's summary was refused after 10 s right after 34,000 gifts went through Post to the books, until Postgres counted `fin_transactions` by itself. Reproduced through the route the button uses; 4,000 gifts were fine (0.7 s).
- A posting of 1,000 gifts or more now has the table counted before it answers (`server/core/countTables.js`, which the imports use too). The summary answers in 5.2 s, and the posting takes about a second more. No query and no limit changed.
