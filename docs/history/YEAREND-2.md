# YEAREND-2 · No EIN, no statement; and the difference adds up (16 Dec 2026)

Three findings the morning after YEAREND-1 reached staging, all on the Tax Receipts page, all reproduced there by hand.

- **The run "with no EIN" had one.** With receipts on, saving an empty EIN is refused, so the box stayed empty while the
  number stayed on file, and Make ran on the saved one with nothing on the page saying so. The server had refused a blank EIN
  all along. The fix a reader of the finding would have made, a blank check on the server, was already there; what was
  missing was the page looking at its own boxes.
- **Looking for that turned up two real holes.** "12-345" and "applied for" counted as an EIN. And a paper already made with
  none could be opened, printed and sent once the org filled the EIN in, because every check read the org and none the paper.
- **$22 was a minus sign.** An $11 gift dated later this year is on a statement and not yet in the books, so it comes off
  the difference; the code summed it right and the sentence printed "$11.00". The check for unexplained money passed
  because it read the numbers, not the sentence. Amounts have their own column now, and the test adds up the screen.
- **$60 was somebody erased and in Trash.** Left out added their giving from the plan; the books leave Trash out. Left out
  takes its money from the books now instead of adding it up a second way.
- The same three tests on main: 17, 8 and 2 checks red.
