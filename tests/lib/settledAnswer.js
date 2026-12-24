// tests/lib/settledAnswer.js · A STORED REPORT, READ ONCE IT SAYS IT IS CURRENT (FIX-90, from CI).
//
// server/reports/storedServe.js answers with the stored report while the worker brings it up to date, and says so: the
// answer carries storedAnswer.stale and a sentence. A check that writes a row and reads the next answer raced that worker
// (24 Dec: reports7-same-count read 33 people for 37, reconcile1-checks $0 for $40,000). This reads again only while the
// answer itself says it is out of date. An answer that is wrong and does not say so comes straight back, and fails.
"use strict";
async function settled(read, { timeout = 30000, every = 250 } = {}) {
  const until = Date.now() + timeout;
  for (;;) {
    const r = await read();
    if (!(r && r.body && r.body.storedAnswer && r.body.storedAnswer.stale) || Date.now() > until) return r;
    await new Promise(z => setTimeout(z, every));
  }
}
module.exports = { settled };
