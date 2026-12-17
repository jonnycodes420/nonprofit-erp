# FIX-63 · For the fleet

**The rule, said once:** a giant gift asks whatever is on file, a grant ask saves what was typed, Atlas names its budget and
never blames the data for it, a merge asks about a gift both records hold, the thank-you list starts with the newest gift, and
Finance and Donors name the amount between them.

**Surfaces changed:**
- **Record a gift, + New person, editing a gift:** the "Save anyway?" question. **Settings → the amount Steward asks from.**
- **Grants → Edit:** Amount requested and the other number boxes (a mouse wheel no longer changes any of them).
- **Atlas:** a line above the box with what is left of today's AI budget; the sentence when it has run out; briefings.
- **Data health → Compare, and the same screen from Suggestions and Thank-yous:** "Same gift?", Lifetime after the merge, and
  one walk through a group of three. **Activity:** the merge row.
- **Home → Thank-yous, Communications → Drafts to review, Acknowledgments, a person's profile:** newest first, and "From before
  you used Steward". **Recent changes:** a Clear, with Bring back.
- **Finance → All gifts on file and Donors:** the line about erased people.

**Clicks to try for the next three nights:**
- **FIX-63-F1** · Record a gift on an existing person: $999,999.99, then $750,000, then $9,999,999. Cancel each. Right: each
  asks "Save anyway?" and nothing is saved. Then $25: saves with no question. The question starts at ten times the
  organization's usual large gift and never below $25,000, unless Settings names an amount. **(Needs a write: org_stagewalk.)**
- **FIX-63-F2** · Record a gift → + New person, $750,000. Right: it asks before it adds the person or the gift.
- **FIX-63-F3** · Edit a $25 gift up to $750,000. Right: it asks. Press Save anyway, then record another $750,000 on anyone.
  Right: it still asks. Put the gift back to $25. **(Needs a write.)**
- **FIX-63-F4** · Grants → open a grant → Edit → clear Amount requested, type 124, roll the mouse wheel over the box, Save,
  reopen. Right: $124.00, and Activity shows the old amount → 124. Then 124.50, and 1,240. **(Needs a write.)**
- **FIX-63-F5** · Open Atlas and ask nothing. Right: one line says how much of today's AI budget is left.
- **FIX-63-F6** · When the day's budget has run out, ask "How many donors lapsed this year?" and "Give me a retention
  briefing". Right: both give the same budget sentence, with when it resets, and neither says the figure isn't there.
- **FIX-63-F7** · Add one person three times with the same gift (same day, amount and fund), and one more gift on the third.
  Data health → Compare all 3 → Same gift each time → Merge. Right: Lifetime is the two different gifts added once, one
  thank-you draft waits, and Activity shows a merge row for each, opened by the person's name. **(Needs a write.)**
- **FIX-63-F8** · The same three again, but press Two gifts. Right: both copies stay and Lifetime counts both. Undo from
  Recent changes: every record, gift and draft is back. **(Needs a write.)**
- **FIX-63-F9** · Home → Thank-yous, then Communications → Drafts to review. Right: the first draft is the newest gift, no
  draft in the ready list is from before the org's first day, and the heading counts only the drafts shown.
- **FIX-63-F10** · Open "From before you used Steward", Clear, then Undo. Right: the section empties, then the same count is
  back. Nothing is marked sent. **(Needs a write.)**
- **FIX-63-F11** · Compare Finance's All gifts on file with the total on Donors. Right: equal, or both name the same amount
  from erased people, and the amount opens its rows with no name on them. Ask Atlas "What is our lifetime total?": Finance's.
- **FIX-63-F12** · **Off the happy path, as a staff member:** merge two records whose shared gift somebody else entered. Right:
  it says only the person who entered a gift, or an administrator, can remove it, and both copies stay. **(Needs a write.)**
- **FIX-63-F13** · **Off the happy path:** on Suggestions press Accept on two records with the same gift. Right: nothing merges, and
  it says to press Compare.

**What could have broken nearby:** a merge with no shared gift (no question, as before); undoing a merge made before this
build; a gift with a receipt, a refund or a pledge (never offered for removal); a day's two gifts thanked in one letter; the
import preview's own large-gift question; deposit sheets with a large check; number boxes everywhere (arrow keys still step).
