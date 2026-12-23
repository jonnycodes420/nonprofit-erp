# REPORTS-7 · Build a report by finishing a sentence

**What it was for.** The builder was a form of fields, operators and values that only someone who already knew the
schema could use. The brief asked for a sentence anyone can finish, with its answer beside it, and the same count in
every place the count appears.

**Shipped in two pull requests, as the brief allows.** The first: the Build a report box (item 1), the builder as a
sentence (item 2), the new words about giving (item 3), and the phone and dark layouts (item 6). The second: the tabs
and Your reports (item 4) and the answer beside each ready-made report (item 5). The rail stays until the second lands.

**What we learned.**
- **The sentence is a view, not a format.** Everything the sentence edits is one place in the saved definition
  (`client/src/lib/reportSentence.js`). A definition the sentence can't say (or-groups, nesting) keeps every rule:
  the sentence says the plain part and "and N more rules", which opens the old rule editor. The new test round-trips
  every fixture shape through it.
- **Saved reports read "this year" as July to June in every org.** `rbTokens` called `reportYearBounds` without the
  org's start month, so a January org's saved "First-time donors this year" counted from 1 Jul. It now reads
  `orgPeriodBounds`, like the ready-made reports. Planting the old line back turns the new test red (January org,
  13 vs 31).
- **"Gave last year but not this year" had to be LYBUNT's own predicate.** It calls `bunt.gaveBetween`, the window
  `buntSql` uses, so a soft credit, a deleted gift or a sample gift counts the same way in the sentence and the report.
  Planting calendar years in place of the org's years turns the test red in the July org.
- **The count is a mode of the run route, not a new route.** `POST /report-builder/run` with `countOnly: true`, so the
  viewer may count exactly what a viewer could already run (the access list names that route), and nothing more.
- **"Gives on a schedule" is a running recurring plan.** The monthly-giver rule (`givesMonthly`) is a median over gift
  dates computed in JavaScript and cannot be a SQL predicate; a schedule is what Steward can show.
- **"Show as" (table or chart) was left out.** The builder's result is a table everywhere it is read (the CSV, the
  PDF, the emailed copy); a chart choice would be saved and then read by nothing.
