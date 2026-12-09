# ATLAS-22 · One net figure per person, and every date, limit and follow-up the fleet used

**Invariant:** every per-person figure in an Atlas list or ranking is the same net figure the Donors list shows, and
every date, limit and follow-up phrasing the fleet has used gets an answer or a refusal that names the reason. Class 1
(one number, computed once).

**Why.** Jarvis (8 to 9 Dec) found list rows that disagreed with the lifetime beside them (W76 $25 vs $20), date words
refused ("in total", "in calendar 2026"), "after refunds this year" answering refunds only, "top 5" and "five of them"
refused, "how much of that was refunded?" read as a date, "thank-yous since Nov 23" answered with conversations, and
"what changed today" answered "no readout yet". Each reproduced on staging (34a6d949, the walker) before any code.

**Causes.**
- Lists: `askEngine.whoRows` added each person's counted gifts (gross); a refund row is not a counted gift. It now nets
  each person through `periodAmounts.periodCents`, the Donors list's own read (filtered plans: the set's money rows).
- Date words: `orgTotal` wanted whitespace before "in total" and had no "calendar YYYY" or "after <date>"; a basis with
  "this year" fell to the refunds reader. `fundTotals` read "Annual Fund raised" as "fund raised" and refused "annual".
- Limits: the catalog's top regex took no "list" opener, no number words, no "N of them"; `donorRank` gave up on a
  period tail. The cap (50) is now said when asked past it.
- Follow-ups: `followSubject.js` keeps the prior answer's days for "how much of that was refunded" and slices the last
  list for "five of them"; `answers.priorContext` carries the last list for ordinals. `multiPart.js` answers each part
  of a question in parts, carrying the days a part named to the parts after it.
- Counts: gift counts in a period come from Reports' gifts rows, counted by the one rule, and name their days. The
  staging "6 against 5" was not a wrong count: at 05:33 ET six gifts were dated Mon Dec 7 to Dec 9 (two more, on a
  deleted person, were left out). "Thank-yous since <date>" is the waiting queue from that date, with sends beside it.
- Today: `dataChanges.js` is the week's read for one day plus her Recent changes for the day, grouped and counted.

**The night's variation.** The same words answered in the Atlas panel and refused in Home's Ask box: Segment 6 asked
"What is waiting to post?" and "How much is left on the Annual Fund goal?" in the Ask box (question_log surface "why",
3 of 3 unanswered) while the Atlas panel answered both at 23:32 and 04:32. No Atlas reader changed between the builds.
Fixed: POST /ask tries Atlas's code readers before it refuses, and reads first the words its catalog read wrong
(`homeAsk.codeAnswer`), so both boxes give the same line.

**Rows needing repair:** none. Every defect was in how an answer was read and said; nothing stored was wrong.
