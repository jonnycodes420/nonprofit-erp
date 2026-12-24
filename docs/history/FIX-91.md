# FIX-91 · Home and the Call List agree, and a pledge keeps its due date (2026-12-24)

**Why.** FIX-89's walk found a lapsed donor with $450 at stake first on the Call List and not in Home's five, whose top was
$375. FIX-90's found a sheet's Pledge Date used as the day its pledges were due.

1. **One pick.** Home ranked the deck by a guess (Insights' 12 months, which end on the last gift in the file), took five,
   and only then read what was at stake for those five. `fiveStake.js stakesFor` now reads it for everybody on the deck in one
   statement, with the figure sources' own conditions, and `rankMoves` ranks by it. It replaces up to three reads a row, so
   Home reads the database less than before. `weekFive.js pick` is the week's five as they stand; Home draws it, the Call List starts with it and
   goes on in the order Home draws the next person from, and Atlas reads Home. Before, the Call List dropped do-not-call and
   people reached, Home dropped anybody whose gift came in this week, thanked or not. Both now keep somebody who waits for a
   thank-you until they are thanked.
   Where they still differ the sentence says so: your own people come first, the five stay until Monday, marked do not call.
2. **Two days on a pledge.** `shared/pledgeDates.js` says which column is which for all three doors (the sheet reader, the
   workbook screen, the gift ledger). Pledges have no column for the day they were promised, so it goes on the note.
3. **A fund's rows.** The two 500s in `real-shaped` were requests that named no fund: `orgOwns` says yes to a blank id, and
   there was no card to read. That is a 404 now, and a fund asked for always has a card, zeros when it is empty.
4. **Call, with no number** and 5. **`suggest-rules` alone** were one bug: `channel.js` asked a registry nobody had filled yet
   whether a step was Steward's own. It loads `boot/signalReaders.js` itself, as every other registry there already did.

**Chosen.** A sheet with only a Pledge Date is not held for an answer: the check page says no due date was given and that she
can set one. "Who should I call tomorrow?" stays Ask's morning list, which knows tomorrow's meetings; every "now" or "this week"
wording is Home's five. With the agent on, "this week" is still the agent's to answer,
and its `who_to_call` look-up is Home's five (CI caught the first try, which took the question from it). A call question names nobody marked do not call, and says "Start with" for somebody with no number.
