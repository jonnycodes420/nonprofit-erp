## NEWYEAR-1 · The tests stay green on New Year's Eve (2026-12-28)

Found in the review of FIX-204: `connect5-every-source` fails on main as soon as the clock is on January 1 UTC, which is
7 PM on December 31 in New York. It would have blocked every merge that evening and the next day.

**Steward was right about the money, the tests were wrong.** Atlas answered "You raised -$20 so far this year", and the check
that reads its sentence threw the minus away.

The whole battery was then run with the machine and Postgres on a shifted clock, on the evening of December 31 and on
January 1, New York time. What failed, and why:

| Suite | Cause |
|---|---|
| connect5-every-source | `surfacesAgree.js` read "-$20" as $20, and asked Top donors by household for a refund's minus when the household gave nothing this year |
| surfaces-agree (new case) | the household statement's key added in a member whose only row that year is a refund of an earlier gift |
| ask2-plans | "30 figures or more" was a count that holds only when this day last year had a gift; it's now counted from the cases |
| finance-gift-stamp | left out its December 31 gift on December 31, then expected it in the total |
| demo-tidy | made invites that end on 2027-01-01, a date written by hand |
| flows6 | 395 days before the 31st is the 1st of this month a year ago, so a late giver read as a December giver |
| flows9-truth | its browser was on UTC while its organization is in New York |
| import5 | asked that no pledge be due "today", and the right due date is December 31 |
| parity4-show-me | its organization was on UTC while its gifts are dated by New York's day |
| smoke-walk | its browser was on UTC while its organizations are in New York, so Transactions opened on next year |
| perf-app | checked its made-up organization's size by "gifts this year": none on January 1, and too few until about July |
| atlas3-answers, atlas5-dates-and-waits, atlas6-grounded, atlas16-every-path, parity4-show-me, reports4-foot, reports7-same-count | their questions and gifts name days this year, which are ahead on January 1; each now runs at noon on the next November 17 |
| atlas27-arithmetic | its questions say "in 2026" and its answer key stopped at today, even once today is in 2027 |
| ask4-query-guard, fix14-meeting-counts | a fixture dated earlier this year |
| agent5-atlas | a reminder more than 300 days off is said with its year |
| atlas17-boundaries | a month with nothing raised reads "Nothing was raised in", which is $0 |
| fix154-stays-with-group, fleet W-1208-Email-01 | "last fiscal year" was written as last October, which is this fiscal year until July |
| flows5, flows16 | an event last month is in last year, and its date is said with its year |
| fleet W-1207-Atlas-04, W-1208-Volunteers-01, W-1219-Receipts-01 | gifts, shifts and hours dated earlier this year |
| fleet W-1209-Insights-01 | a gift ahead was dated December 1 next year, more than a year away until next December |
| fleet W-1216-Receipts-01, W-1216-Receipts-02 | Tax Receipts opens on last year early in the new one, as it should; the walk now picks this year |
| parity1-donor-tags | its gifts are dated days ago, and in January those days are December's, so the year-end rule answers first; it now runs at noon on June 17 |
| import4-layers | $12,500 more of a three-year pledge falls due in 2027; the sum is now worked out by year |
| onboard1-setup | the imported file's last gifts are from 2025, so nobody "gave last year" in 2027; its years now move along |
| onboard3 | the deadline is June 30 from January to June, because the fiscal year's end is then the sooner of the two |
| org-blindness, voice4-does-it-all, truth5-amounts, stale1, walkb1 | gifts and hours dated earlier this year; they are never dated ahead of today, or in last year, now |
| people1-deceased | "a date after today" was 2027-01-01 |
| polish7, real-shaped (a gift from Stripe five days ago) | a day in another year is said with its year |
| real-shaped (a gift nobody confirmed) | asked with no year, the statements page reads last year's early in January; it is asked for this year's too |

**One fault in Steward, with no money in it.** When a donor had gone quiet and there was also a record to link them to, Home's
step was the quiet donor and their profile's was only the link (the demo's Theresa Abernathy, from January 1). A move on
Home's deck now comes first on the profile, the Next line and the ask as well (`nextMoveOf.js`, `personAsk.js`).
`suggest-rules` holds it: red before, green after, whatever the date.

**The demo organization could not be seeded from January 1**, so every run of the tests, and staging's own seed, would have
stopped there. Three things in it could not be true in January: a year-end page needed ten gifts since January 1; the
Spring Appeal took this spring's gifts before spring; and one prospect promised as "Some" crossed into the mid donors and
read "Strong". Each now holds on any date. Still open, for its own build: the seed stops again in March (seen at March 20,
fine at February 20), when a made-up stock gift falls inside the 30 days whose receipts it writes as plain money.

FIX-211 replaces the "by household" line in `surfacesAgree.js`: whether a refund-only household belongs in that list is its
question, and the line here only sets that one case aside.

**Two things this taught.** A test's organization, its browser and its gift dates belong in one time zone. And a check that
says "not today" about a fixed date goes red on that date: say what the date is.
