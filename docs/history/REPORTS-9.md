# REPORTS-9 · Build a report by writing it or checking it off

**What it was for.** REPORTS-7's sentence was easy to read and hard to search: a filter sat behind a gold word, one at a
time. The brief asked for every filter in view, how many match beside each, and a plain field to write in instead.

**Part 1 of 2** (this pull request): the top of Reports, the Filters and Columns panel, what a check means, the numbers,
plain phrases read by ordinary code, and the phone, narrow, dark, empty and failed states. Part 2 is suggestions as she
types and AI reading what the ordinary code could not; it is at the end of this file.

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

## Part 2 · What it offers as she types, and AI for the rest

**What we learned.**
- **Ordinary code was guessing quietly about amounts.** "Biggest gift topped $2,500" came back as "gave exactly $2,500 in
  all" with "biggest gift topped" said to be unread, and "first gift after 2020" as a last gift date. "Everything else is on" was
  then untrue. An amount or a date now stays with the words before it: all of it is read, or all of it is said back.
- **A model's answer is a suggestion about her words, so it is checked against her words.** The first check looked for words
  like "under" to catch a rule the wrong way round, and "topped $300" read as "$300 or less" went straight through. It is
  the other way now: an end needs a word in her sentence that points its way, or it is said back.
- **Half a clause is the dangerous half.** "Never came to the July gala" with only "July gala" read is the list of people who
  came. A clause is taken whole or not at all.
- **The read that asks a model is a POST.** The AI switch counts each call, and a GET changes nothing.
- **A box checked while the sentence is being read wins.** The answer on its way is let go, and she is told.

**A real model, checked on staging after the merge.** Staging has AI on (this file first said it was off). Twelve sentences were tried on
24 Dec: two needed no AI, seven came back right ("short of $500", "haven't heard from in two years, biggest gift first", "after
3/5/2025"), and three were said back ("love dogs", "rich people who like opera", and an attempt to trick it). No wrong filter. One it
should learn: "at least six gifts" is said back. Each took about 1.4 seconds.

**The guard, seen red.** §11 to §13 of the same suite. Each defect was planted, went red, and was put back: an amount taken without the
words before it (§12 and §13, 6 checks); a number she never wrote (1); the first of the
month taken when she named the 5th (1); the check on "not", "over" and "under" taken out (3);
half a clause kept (1); a tag the org doesn't have (3); a suggestion made after a "not" (§11, 1); the org's tags put in
what the model is told (1).

**After the first push.** Semgrep refused two lines of `shared/reportAsk.js`: a search pattern built from the model's value, and a
length comparison. No pattern is built from a value now; her words are taken apart by fixed patterns and compared. That turned up a
real hole: "since 3/5/2025" would have taken May (from "5/2") or March 1 (an end of the month). A day she names is now the only day taken.

**A flaky suite fixed on the way.** `scale2-same-numbers` §3 passed only on its retry in this branch's CI. It compares answers byte for byte,
and a stored report that something wrote near since carries a note ("being brought up to date") even when every number is right. The
note is set aside and everything behind it is still compared on the first read. With the server's 300 ms grace taken away, a truly old
total is still red and the answer that differed only by its note is not.
