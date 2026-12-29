// server/donors/refundAfter.js · FIX-205. WHAT FOLLOWS A SAVED REFUND, AND CAN NEVER UNSAY IT.
//
// The refund is on the gift, and a card may already have it back, before any of this runs. So nothing here throws: each
// step is its own transaction, tried again if it fails, and one that still can't be done is said in the answer's words.
//   step       one of those steps: the Undo header, the thank-you work
//   again      whether to try once more. The gift's receipt asks it too (refundCore.js settleReceipt)
"use strict";
const Q = require("../db/query");
const TRIES = 3;
// Whether to try again, after a pause. "Busy" has already waited three seconds for a connection, and this keeps the gift's
// lock and its connection meanwhile, so it asks once more and then lets go.
const again = async (e, go) => {
  if (go >= (e.code === "busy" ? 2 : TRIES)) return false;
  await new Promise(r => setTimeout(r, 150 * go));
  return true;
};

// fn in one transaction. Its answer, or null when it can't be done.
async function step(name, giftId, fn) {
  for (let go = 1; go <= TRIES; go++) {
    try { return await Q.withAmbientTransaction(() => fn(go)); }
    catch (e) { console.error(`[refund] gift ${giftId}: ${name}, try ${go}:`, e.message); if (!await again(e, go)) break; }
  }
  return null;
}

module.exports = { again, step };
