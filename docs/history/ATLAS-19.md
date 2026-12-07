# ATLAS-19 · Atlas can be vague but never numerically wrong: every figure comes from the screens' own functions, and lists know when one person is filed twice

6 Dec 2026. Class 1 (one number, computed once). A change, not a move. Every quoted prompt was reproduced first on
staging (b338c03) with real clicks in the Atlas panel as the walker (org_stagewalk), the shape read with SELECT-only SQL,
then locally on origin/main (red) and on the branch (green), AI off and with a stand-in model.

- **The model never sums (item 1).** No model on Atlas's path is ever handed rows (no `tool_result` goes back to one);
  the hole was the query plan the model fills for POST /ask (`server/ai/askQuery.js`), whose own SQL adds gift rows up
  its own way. On main, AI on, "what's everything we have ever pulled in?" said $15,384.10 (Finance's All gifts on
  file differs: a refund row) and a fortnight said $11,173.60 against Reports' $11,128.60. `server/atlas/closestFigure.js`
  runs after planBridge: a plan that sums or counts gifts by dates only is Reports' `gifts` figure for those days
  (orgTotal.js, new period kind `span`); with no condition it is the lifetime total (allGifts.js); anything else that
  adds up gift money answers "I can't add that up the way your screens do, so I won't guess. Here's the closest figure
  I can stand behind: …", the span's total or the lifetime total, never the plan's figure. Lists, people counts and
  non-gift measures keep their answers. The hard arch rule `model-sums` fails on a `tool_result` in a model-path file
  or a routes/atlas.js without `CF.guard(` (both planted, both red).
- **One person filed twice (item 2).** The walk org's "Ledger Recheck One" is four records with one name and one email,
  each $2,686.20. The Donors page lists records, so the ranking took three slots with one person, and the threshold
  said "counted once each" over four copies. `server/atlas/sameName.js` reads Data Health's own pairs
  (`GET /data-health/duplicates`, findPairs with its dismissals and spouse links) as the person asking, joins chains
  into groups and keeps each group once at its first record. Nothing adds two records' amounts: Data Health hasn't said
  which gifts are the same gift. A ranking reads past N so N distinct people fill it; a threshold keeps the Donors
  filter's record count and says how many people that is, and why.
- **Year-end (item 3).** "Brief me on year-end" went to a person's brief, "How's year-end going?" to the campaign
  reader. `server/atlas/yearEnd.js` reads the Year-end card's own route (`GET /home/cards` → `yearEnd`) before the
  briefing and campaign readers, and the briefing has a `year_end` facet. A goal, a receipt or a statement is left to
  its own reader.
- **"So far" with a count (item 4).** orgTotal only stripped "so far" at the end, so "in December 2026 so far, and how
  many gifts have we received" was one unreadable period. It now takes "and how many gifts …" off as a second facet,
  counts the same figure's rows, and reads "so far" before or after the period.
- **Item 5.** Three new phrasings per shape are in the suite; "donors over a grand" fell to Ask's single-gift filter
  and "our five biggest supporters" to the Everyone count. donorRank reads "a grand"/"5k", a noun-led threshold, and
  "<N> biggest/largest <givers>".

Found and left for the next brief: a period question with a filter in it ("how much came in by checks … this month")
is read by orgTotal as the month's total, the filter dropped.
