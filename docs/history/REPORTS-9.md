# REPORTS-9 · Build a report by writing it or checking it off

**What it was for.** REPORTS-7's sentence was easy to read and hard to search: a filter sat behind a gold word, one at a
time. The brief asked for every filter in view, how many match beside each, and a plain field to write in instead.

**Part 1 of 2** (this pull request): the top of Reports, the Filters and Columns panel, what a check means, the numbers,
plain phrases read by ordinary code, and the phone, narrow, dark, empty and failed states. Part 2 is suggestions as she
types and AI reading what the ordinary code could not.

**What we learned.**
- **A box is a rule, not a second format.** `shared/reportPanel.js` reads and writes the saved definition that has always
  been there. A saved report's rules that no box can show stay as tags that open the rule editor, so nothing converts.
- **"$500 or more" is a new word, not a change to an old one.** Saved reports hold `gave_total` ("gave over"), which leaves
  out exactly $500. The panel writes `gave_between`, which includes it. Changing the old one would have moved saved counts.
- **"Gave over $500" as written means $500 or more**, as the approved picture shows; the tag says "$500 or more" so she sees it.
- **Never half-read a "not".** The first cut read "never gave over $500" as "gave over $500". A clause with a "not" in it is now
  read whole or said back as unread.
- **An amount field of an org's own printed its cents.** A custom money field is stored as cents text, and the column showed
  50000 for $500. It now reads as dollars, on screen and in the file. Tags and kinds of person printed as code
  (`["Board"]`); they now read as words, from the one place that writes every row.
- **`Card` takes no className.** The grid looked right at 1440 by luck; the panel is a plain section now.

**The guard, seen red.** `tests/reports7-same-count.test.js` §5 to §10. Each defect was planted, the suite went red, and it
was put back: exactly $500 left out (§5, 2 checks); a second city replacing the first (§6, 2); choices read without the
org (§6 and §8); nested rules dropped (§7); "not" read as its opposite (§9); a column's move dropped (§10); a cell of tags
left as code (§10).
