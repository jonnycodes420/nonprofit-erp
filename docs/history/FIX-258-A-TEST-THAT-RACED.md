# FIX-258-A-TEST-THAT-RACED

`tests/auto1-send` §12, "who the check leaves alone", went red once on a pull request that touches no journeys, and passed on
its retry. The test raced. Nothing in Steward changed.

- **What happened.** Adding people to a journey asks for a check of that organization about a second later. The test wrote its six
  people (closed three days ago, in the Trash, a moment ago) in separate saves and then paused the journey. On a slow machine the
  check came in the middle: it found steps closed a quarter of an hour ago in a journey that was still running, and moved on.
  The pause landed while it worked, so the next step rightly didn't open.
- **Was a paused person moved?** No. Their Thread was closed before the pause, so their step read as done. No next step opened and
  no email was made. Turning the journey back on picks them up (`server/shared/journeyPaused.js`).
- **The repair.** The six people and the pause are one save, so a check sees all of it or none. The checks are word for word the same.
- **Proof.** With the check held to land in the middle, the old test fails with the same people moved. The new one passed 12 of 12
  with the check landing before, inside and after that save, and still goes red when the check stops leaving paused journeys alone.
