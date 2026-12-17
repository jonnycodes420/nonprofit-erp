# BOOKS-1 · where Steward and QuickBooks agree each morning, to the cent

**Why.** A bookkeeper trusts the books. Steward sent gifts to QuickBooks and read gifts from it, and never said whether the two agreed. The QuickBooks panel's Sync sent everything waiting on one press with no list first. Setup and the public site offered connections nobody had ever walked.

**One matcher.** The QuickBooks read already decided which gift a line is. That part of `planRead` moved, unchanged, into `qboRead.matchLines`; the check calls it. The check adds only what the read never needed: what Steward sent, compared by the entry's id and its money today, and sets that add up exactly (`shared/numbers/depositMatch.js`, the capture card's).

**The proof is inside the check.** Every QuickBooks line looked at is in Agree or In QuickBooks only, once, and their cents add up to what QuickBooks said. If they don't, the check is saved as failed and shows no figure. A changed amount is a difference on both sides, each naming both amounts.

**Rows are stored, agreement isn't re-asked.** A gift agreed at its amount isn't compared again unless QuickBooks says its entry changed. An open row is carried onto each next check however old. A row answered from the card moves to Agree through one query (`liveRowsSql`), without asking QuickBooks.

**By company.** Everything is keyed by the QuickBooks company, never the connection row. A reconnect wrote an empty mapping, so the same company came back with no accounts and a later start day; `lastMapping.js` brings back that company's own.

**Sync.** Each gift on the list carries a fingerprint of what would be written. Send passes them back, and one mismatch sends nothing. Writing the suite found two defects in this build's own first draft: a gift with no account that wasn't on the list still went through, and Sync all would have entered a second time the gifts the check had just matched to the bookkeeper's own entries. The second was true on main for every organization whose bookkeeper also types checks. Those are now held, with their reason.

**The walk found what the suite had not.** Checking the same day twice (Check now, then the next morning) read entries that had already agreed, while the gifts they matched had been set aside as settled. A whole deposit and a Stripe payout came back as "only in QuickBooks", two of them with a Record button that would have entered the money twice. `books_check_rows.txns` now keeps every entry behind an agreement, and when one is read again the whole set is judged again. An entry that once matched and no longer does is never offered as a new gift. Planted: 4 red, and 1 red for the Record button. The walk also found a count that wasn't its rows, and a signed-in-again company still asked to sign in (1 red when planted).

**The list of connections.** `shared/connectionsLive.js`. A connection that writes into somebody else's system is offered once it has been walked on a real account. Xero and Constant Contact had only ever met our copies of them, and both were listed as "Connects" on the public site. QuickBooks sits behind the founder's switch for each organization until the sandbox walk.

**Red first.** On main there is no check: every section of `tests/books1-morning.test.js` fails, and the §10 cases of `tests/connect5-every-source.test.js` too. Planted and watched go red: the two-deposit set not looked for (11 red); a refund counted as plus (the check refuses to show itself); a refund offered as a gift (5); the sent list not kept by company (1); the mapping not restored (3); another company given the mapping (1); Send not checking the list (1); found gifts not held (3); a check that writes to QuickBooks (4). For §10: the sign-in hold not read from the list (2), a connection left off the list (2), setup naming one that isn't live (1), the public list not reading it (1).

**Not done.** Auto-sync has no list to look at, so it can still send a gift the check found in QuickBooks; it is off everywhere unless an admin turns it on. A gift matched to an entry the bookkeeper later deletes stays agreed, because QuickBooks' query doesn't report deletions. Journal entries aren't read.
