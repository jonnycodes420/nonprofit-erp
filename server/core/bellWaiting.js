// server/core/bellWaiting.js · FIX-134. WHAT ELSE WAITS FOR HER IN THE BELL, handed over by the product it belongs to.
// The emails that wait for an admin's yes are Outreach's and the bell is Core's, so Outreach registers the reader
// (server/outreach/bellWaiting.js, loaded by server/boot/signalReaders.js), as Money does for a gift's door (giftDoors.js).
// Not in bellNotices (bell.js): that list is also what a phone is sent, and nobody asked for this on a phone.
"use strict";
let reader = null, name = null, loaded = false;
const onWaiting = (what, fn) => { name = what; reader = fn; };

// { lines, failed }: `failed` names it when it could not be read just now, and everything else in the bell still shows.
async function waitingLines(query, req) {
  if (!loaded) { loaded = true; require("../boot/signalReaders"); }
  if (!reader) return { lines: [], failed: [] };
  try { return { lines: await reader(query, req), failed: [] }; }
  catch (e) { console.error(`[atlas/activity] bell ${name}:`, e.message); return { lines: [], failed: [name] }; }
}
module.exports = { onWaiting, waitingLines };
