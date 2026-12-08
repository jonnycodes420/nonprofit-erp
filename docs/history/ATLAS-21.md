# ATLAS-21 · Not now never writes, and every Atlas total nets refunds and says what it counted

**Why (Jarvis, 7 to 8 Dec, staging):** "tester clicked Not now, Atlas recorded it anyway (Pledged $6,070 to $16,070), its
Undo did not remove it", plus totals that reached a gross sum on some wordings, and several question shapes Atlas could
not answer.

**Item 1, what the audit log showed:** the browser sent the card's yes (`POST /atlas/actions/:id/yes`) six seconds
after the card drew; no Not now reached the server. A pledge was money written on one click (ATLAS-15's confirm step
covered gifts only). Underneath, the yes and the no each read the card JSON and wrote it back on their own: on main a yes
racing a Not now were both taken with the pledge written, and two Records at once wrote two pledges. Atlas's Undo only
removed gifts, so the pledge line said "undone" and the pledge stayed.

**The rule now:** an Atlas card has one decision, ever (`atlas_card_decisions`, keyed by the card;
`server/atlas/cardToken.js`). A yes needs the card's own token (an HMAC shown with the line, so a GET writes nothing) and
loses to a Not now; a yes that wrote nothing gives the card back. Money cards (gift and pledge) open the confirm step;
Do all never records money and only does cards whose tokens it was shown. Undo removes what the line wrote, or says it
could not.

**Items 2 to 6:** `totalAmount.js` routes "total amount" wordings to the one figure and honours "after refunds" and
"gross" (`shared/numbers/refunds.js` withBasis/basisLine: gross is net plus the refund rows' money, never a second sum);
every total ends with a Counted line. `biggestDonor.js` ranks any period a total reads. `waitingPost.js` answers from
Finance > Post to the books' own route, "nothing" included. `thanksCount.js` says "all time" and the shorter window
when Home shows one. `goalWords.js` reads "left to raise for X"; a model read that times out says so
(`rowsSteps.READ_FAILED`) instead of "AI is off", so the same words get the same answer.

**Tests:** `tests/atlas-negative-never-writes.test.js` (new: every card type, double clicks, twelve yes/no races, the
token, the confirm, Do all, Undo, the officer); `tests/atlas16-every-path.test.js` §9 (items 2 to 6).
