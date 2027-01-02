// server/shared/againIfStuck.js · FIX-249. TWO CHANGES THAT WAITED FOR EACH OTHER: THE ONE THAT WAS STOPPED IS DONE AGAIN.
//
// Postgres ends one of them ("deadlock detected", 40P01) and nothing of it was saved. `fn` is one whole transaction and nothing else:
// never anything that has spoken to Stripe, sent an email or answered somebody. Any other error is the caller's, at once.
"use strict";
const TRIES = 3;
async function againIfStuck(fn) {
  for (let go = 1; ; go++) {
    try { return await fn(); }
    catch (e) { if (!e || e.code !== "40P01" || go >= TRIES) throw e; }
  }
}
module.exports = { againIfStuck, TRIES };
