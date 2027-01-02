# FIX-258-A-TEST-THAT-RACED

Two reds by chance in `tests/auto1-send`. The first was the test's own. The second was Steward's.

## §12, "who the check leaves alone": the test raced

It went red once on a pull request that touches no journeys, and passed on
its retry. Nothing in Steward was wrong.

- **What happened.** Adding people to a journey asks for a check of that organization about a second later. The test wrote its six
  people (closed three days ago, in the Trash, a moment ago) in separate saves and then paused the journey. On a slow machine the
  check came in the middle: it found steps closed a quarter of an hour ago in a journey that was still running, and moved on.
  The pause landed while it worked, so the next step rightly didn't open.
- **Was a paused person moved?** No. Their Thread was closed before the pause, so their step read as done. No next step opened and
  no email was made. Turning the journey back on picks them up (`server/shared/journeyPaused.js`).
- **The repair.** The six people and the pause are one save, so a check sees all of it or none. The checks are word for word the same.
- **Proof.** With the check held to land in the middle, the old test fails with the same people moved. The new one passed 12 of 12
  with the check landing before, inside and after that save, and still goes red when the check stops leaving paused journeys alone.

## §13, "ten people at once": Steward asked for two connections where one does

- **What happened.** On a slow machine 14 of 22 presses were answered "Steward is busy, try again." Nothing was half saved, and no
  email went that shouldn't.
- **Why.** Finishing a journey step took the person's turn on one connection and then asked for another to save on. With as many
  people finishing steps at the same instant as the pool has connections (ten), each waited for the others until the three second
  limit. Older than FIX-258: its one save kept the shape it found.
- **The repair.** A journey's turn and what it saves are on one connection (`withLockAndWork` in `server/db/query.js`,
  used by `server/shared/personLock.js`). Waiting for a turn is unchanged. Only the journey's turn: receipts, memberships and thank-yous keep theirs as it was.
- **Proof.** §13 "two connections, and one Done not finished yet" stops one person's Done half way, on a server with two
  connections, and presses five others, one of each way to finish. Before: 503, 503, 503 and the first one 503 too. After: all saved.
  It waits for no clock, so a slow machine can't change it. No limit was raised and no check loosened.
