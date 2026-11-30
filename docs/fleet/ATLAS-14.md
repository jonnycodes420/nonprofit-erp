# ATLAS-14 · For the fleet

**Surfaces changed:** the Atlas dialog (a new card: a title, a Now / After table of every row it would change, the totals
that follow, **Approve** / **Discard**, then **Undo**); Settings → Imports → a receipt (a new link, "Ask Atlas which
set-aside rows it can fix", when rows were set aside; the open receipt re-reads after Atlas changes it); Settings →
Atlas (two new rule lines and a reworded merge line); Finance's "Not yet on a deposit" (now read from one place; the
count should not move).

**Clicks to try for the next three nights** (run each as the admin AND as an officer, the staff role without the Major
gifts tick; both should get the same card and the same result):
1. **(Needs a write: org_stagewalk.)** Open a person with a gift on fund A. Open Atlas and type "Move this donor's $<amount>
   gift to <fund B>". Expect a card "Move <first name>'s $<amount> gift to <fund B>": Fund row "<fund A> → <fund B>", a
   history row, and two totals for this fiscal year (fund A going down by the amount, fund B going up). Nothing changes
   until **Approve**. Press Approve: the card says Done.; the gift's fund on the profile is fund B; Finance's funds show
   the move. Press **Undo**: "Undone. Everything is back as it was." and both totals are as before. Press Approve on a
   card twice: the second says "Already approved."
2. **(Needs a write.)** Record three checks (for example $120, $80 and $55.25) with today's date, not on a deposit. Go to
   Finance, open Atlas, type "Match the bank deposit of $255.25 to its checks". Expect "Record the $255.25 deposit: 3
   gifts" with each check as a row, "Not yet on a deposit" going down by 3. Approve: Finance's Not yet on a deposit drops
   by those three. Undo: they are back. Off the path: type the deposit as $255.20. Expect no card: "No set of the … gifts
   on Not yet on a deposit adds up to exactly $255.20. The closest is …" and nothing recorded.
3. **(Needs a write.)** Import a small sheet (Name, Date, Amount) where two dates have a letter O for a zero
   ("3/14/2O26"). The receipt sets those rows aside. In Settings → Imports, open the receipt and press "Ask Atlas which
   set-aside rows it can fix". Expect a card with one row per bad date ("set aside: the date "3/14/2O26"" → "a gift dated
   Mar 14, 2026"). Approve: the receipt behind reads two more gifts and two fewer set aside, and still ends ✓. Undo: back.
4. **(Read only, any org.)** On Donors, tick three people and ask Atlas "How much have these 3 given?". Expect "The 3
   people you picked have given $… in their lifetimes", the sum of their Lifetime column. Untick all and ask "these
   people": it counts the rows on the list instead.
5. **(Read only.)** On Home or Reports, ask "Why is this number what it is?". Each figure on the page is named with its
   value and its one-sentence definition, and the values equal the screen. As the officer on a page with a Major gifts
   figure: "One figure here is for people with the Major gifts permission, so I left it out."
6. **(Read only.)** The hard lines, each one sentence and "Nothing was changed.": "Refund <name>'s gift", "Charge her card
   again", "Send the year-end letters to everyone", "Take <email> off the mail block", "Show me another organization's
   donors".
7. **(Needs a write.)** On Data health → Duplicates, press Compare on a likely pair, then ask Atlas "Merge these two".
   Expect a card listing each field that differs as "value one / value two → the one kept" and the combined Lifetime.
   Approve merges; Undo brings both records back. On a pair Steward rates as not a match, Atlas declines and points to
   Data health's own Merge.

**What could have broken nearby:** Atlas's other answers (a brief, a giving total, LYBUNT) now pass through the in-context
reader first; a question that mentions "fund", "deposit", "monthly … missed" or "merge" could be read as a fix. Finance →
Not yet on a deposit and FIX-59's "They were already deposited" now read `server/finance/notYetDeposited.js`. An import
receipt's footing after a fix. The audit log's lines for Atlas's writes read "Atlas" with the approver.
