# main-fix · The campaign test stays well inside its five minutes (2027-01-02)

FIX-201 took `fix132-one-per-address` from 12 seconds to about 280 on GitHub, where a suite is stopped at 300, so a slow machine turned
any pull request red. Campaigns themselves send as fast as before: 300 people in 3.3 to 3.4 seconds before, 3.4 to 3.7 after.

The time was the test's. An email with no answer is asked for again 5 and then 30 seconds later, and the test waited that out four times,
one after another. Saving 19,940 rows right after adding 20,000 people took 20 to 50 seconds, because Postgres had no numbers for them yet.

Now the two waits of §1 run together, the 20,000 are counted first (ANALYZE), and §7 to §12 are a suite of their own,
`fix201-campaign-restart`. Every check is still there (79 and 34, 113 before), no limit was raised and no wait was shortened in Steward.
