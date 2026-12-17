# SIGNALS-1 (17 Dec 2026)

Every product tells Core what it noticed about a person as a signal with its facts, and reads the whole person, signals
included, only through Core.

**Before.** "What's new with ...?" got a count of conversations, or a can't-answer. The timeline had no line for an opened
email, a survey answer, a failed monthly charge, a lapse or a grant, and the lines it had opened nothing. Atlas, Home and the engagement score each
wrote their own SQL against other products' tables, and two of them disagreed about who "came" to an event.

**Built.**
- `server/core/signals.js`: one writer, two readers. `person_signals` (additive). Eighteen kinds (`signalKinds.js`).
- A signal is saved in the same transaction as its row, at every door in the brief. One refused means neither is saved.
- Facts are cents, dates, ids and counts. A name or note is read from its own row when shown.
- No backfill. Each product also states its own rows as signals, so old rows read the same as new ones.
- Merge, erase, deceased and import Undo each follow them.
- The timeline and Atlas say them with one set of sentences (`shared/signalLines.js`), each opening its row.

**Found on the way.**
- Atlas's "why" said "Came to an event" for 42 people in the local demo (126 of 450 such reasons) who were only invited or did
  not come, and counted future shifts as hours for 3. Both now read the signal: came means came.
- Links to a note or a call (`/donors/<id>#item-...`, used by search) opened the right tab and never the row, since
  PROFILE-1. They land on it now.
- An edit to a linked tab no longer pulls her back: a link leads to its tab once.

**Crossings** (`cross-product`): 2,226 pairs and 5,177 lines before, 2,213 and 5,157 after. Done: `server/insights/engagement.js`
17 to 8, `server/ai/why.js` 59 to 53, `server/donors/meetings.js` 5 to 1, `server/atlas/briefReads.js` 2 to 1.
`server/atlas/briefing.js` had none.

**Left, in these first readers** (lines that name another product's table or module): `server/ai/why.js` 53,
`routes/homeLead.js` 25, `server/atlas/answers.js` 15, `server/insights/engagement.js` 8, `routes/homeCalls.js` 5,
`server/atlas/briefOpen.js` 4, `server/insights/nextMoveOf.js` 4, `server/donors/meetings.js` 1. Most read gifts and people,
which need a Core function and not a signal. The ones a signal could answer next: running monthly plans
(`recurring_subscriptions`), open next steps (`threads`) and what is ahead on the calendar.

**Not here.** Moving files. A signal for a pledge deleted for good (its signal goes with it). The waitlist offer in
`server/events/routes.js` names `DONOR_MAIL_ADDR`, which that file never defines; it was so before this build.

**Found by CI, before the merge.** A 25,000-person import ran past its 150 seconds: `import.landed` is written in the import's own transaction, where the planner has no counts of the new rows, and it chose a join that never ended. Both queries now pass over the rows once with no join (83 ms). A signal with no day of its own used its UTC day; it uses the organization's. The dead-control walk took a link to a row of the same page for a person in a list.
