# SQUARE-1 · after a giving source is fully set up, every payment it holds appears in Steward exactly once, and she sees what it will bring in before the first read

**Why.** A pilot organization logs gifts by hand and is about to turn Square on. Read in the code first, then run against main, where the new suite part is red.

1. **A typed gift is a match.** `findCrossSourceGift` looked only at gifts from another source or from Stripe, so a payment somebody had typed in came in a second time. It now looks at any gift this source did not bring in, for a page of rows in one statement (prod is about 65 ms a round trip). It skips a gift that already carries one of this provider's ids, and prefers one no open question is about, so two equal gifts get two questions. An exact name matches as well as an email: it only ever asks.
2. **The first real read is a backfill.** A check with no location chosen succeeded at reading nothing and still set `backfilled_at`, so after the location was saved only the last three days were ever read. `server/connections/firstRead.js` says what has never been read, location by location; `scripts/ops/square1-first-read.js` clears the old marks.
3. **See it first.** `planSourceRows` decides what happens to each row and writes nothing. The read and the preview both call it, so the preview's numbers are the import's. The server holds the rule: no check, a person's or the schedule's, writes a first read that nobody approved. The approval stays on the source until the read finishes, so one that stops part way carries on.

**Found on the way, and fixed because the invariant needs them.**
- No screen could answer a "Same gift?" question. They were written and counted, and the two answers were routes nothing called.
- Square answers for the seller's main location and the last year unless asked otherwise, and Steward asked for neither. Each chosen location and a start date are named now.
- A payment that names only a customer id was dropped as having nobody. The customer is read (a permission Steward already held).
- "Same gift" said yes about a gift deleted since, which lost the payment. It is refused, with a sentence.
- "Two gifts" on a history payment posted it to the ledger as today's money. It keeps the first read's rules.

**Not done here.** Square refunds, other sources' adapters, thanking new donors.
