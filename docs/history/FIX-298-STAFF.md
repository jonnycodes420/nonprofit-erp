## FIX-298-STAFF · Staff screens by keyboard and by ear (2026-12-29)

The staff half of FIX-298 (items 5 and 6). The donors' pages and the colors are their own pull requests.

**What was wrong, seen on a private copy of main (f6e7b04).** Home's figures were named "Raised this month. {definition} Opens
the rows behind it.": the amount was in the button and the `aria-label` replaced it, so 39 of 49 screens had a number nobody
heard. The 16th Tab in Record a gift left the window for the page behind. The Donors headings and tick boxes were a mouse's
only. Every tab was called "Steward".

**What was done, and what was not picked.**
- *Figure.* The name is made from the string that is drawn (`words || text`), one variable, so they can't differ. Dropping the
  `aria-label` was the other way: the "tile" would then be heard as label, number and reason run together, and a chart point has
  no text to fall back on.
- *Windows.* Two empty stops round the dialog turn the cursor (lib/stayIn.jsx). Counting the stops on each Tab was the other
  way: it misses frames, scrolling boxes and radio groups. `inert` on `#root` would also take the toasts and the menus drawn at
  the end of the page. WhyPanel, AskPanel and the first-run welcome draw their own dialog and use the same piece.
- *Saved.* One live part, there from the start (lib/announce.js). A `role="status"` that arrives with its words in it is
  not read by most screen readers, which is why "Saved" was drawn and never said. The words clear after a second and a half.
- *Headings.* A real button lies over the words and takes no mouse press, so a click and a drag still land on the heading and
  the look is the same to the pixel. A sort takes the whole table away while it is read, so the cursor is put back after it.
- *Table roles* all the way down on a computer; none on a phone, whose rows are cards. The household row is one cell across.
- *Left out, as the brief says:* arrow keys along tabs, resizing a column by keyboard, buttons inside clickable cards.

**Held by** tests/lib/staffByEar.js in smoke-walk: on every screen the walk opens, each figure's name holds its number whole, one
`main`, a named tab; then a walk with no mouse. Two checks write, and run in the write leg's own organization.
