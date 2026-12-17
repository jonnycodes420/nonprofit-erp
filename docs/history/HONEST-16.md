# HONEST-16 · a hand-entered gift far above anything on file asks before it saves and feeds no ask until confirmed; a person on file is shown before a second record; memberships, statements, billing and team read the same everywhere, or the difference is named

**Why.** A fleet test gift of $999,999.99 saved with no question and Steward suggested a $1,499,000 ask from it. The same nights filed one person three times, and read four numbers for one year's statements.

1. **The question existed, and each fake raised its line.** It asked at ten times the largest gift ever. One saved fake became the largest, so the next was ordinary. The line is now ten times the largest gift of the last three years, or $50,000 for an org with fewer than ten gifts, or what the org sets; a gift nobody has confirmed is never one to compare with. `shared/numbers/giftOutlier.js`.
2. **Saved through the question is marked** (`gifts.amount_asked_at`). It is money: totals, the ledger and receipts have it. It is in no ask, no at-stake figure and no usual gift, and its whole household has the hold "check" (`mayAsk.js`) until somebody presses The amount is right. Holding every ask, not only the ones that read that gift, is deliberate: an ask beside an amount that may be wrong is a guess.
3. **A person is asked about by name too.** The + Add form asked only on an email; To confirm and Add a volunteer asked nothing. One function asks now (`server/donors/personOnFile.js`). Atlas has no proposal that adds a person of its own; a voice memo does, and passes through it.
4. **Duplicates are groups.** The pairs were right and unreadable: three records made three rows. `server/dataHealth/groups.js` joins pairs only when every record in the group matches every other, so a chain of near names never becomes one person.
5. **Memberships had four rules** for a member whose person is in the Trash. One now: `shared/numbers/memberRows.js`.
6. **The statement numbers were each right about a different thing.** Nothing was recomputed; they are joined into one sum on the screen. "103 rows" was the Donors export, which counts people, so it is named as that.
7. **Roles had three lists.** Setup said "Reports only" for a viewer, and the owner pickers printed the stored word ("admin", "member"). The records count was already one function: 99, 100 and 105 were three moments of an org the fleet was writing to.

**Not found.** Why one save showed two audit rows: every gift on file has one. The test holds it at one.

## HONEST-16b, the same night

The staging walk added one name three times with no email. The form asked each time, but Data health listed nothing: a
letter apart ("Jon", "John") was offered on the name alone, and the same name exactly was not, because `nearNames.js`
answers null when two names are equal. `judgePair` now treats the same name as the plainest name-only pair: low
confidence, never when two emails, phones or addresses say two people. The first fleet test missed it because its three
records shared an email.
