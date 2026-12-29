// server/effects/lapsingKnown.js · FIX-261. WHO READS AS LAPSING ONLY BECAUSE STEWARD PUT THEIR STORED DAY RIGHT. Core asks here;
// Outreach keeps the answer and says how (server/outreach/lapsingKnown.js registers it as the server starts). With nobody
// registered it refuses, so nothing is corrected that a journey could then take for news.
"use strict";
let kept = null;
const register = h => { kept = h; };
const ask = name => async (...a) => {
  if (!kept) throw new Error("lapsingKnown: Outreach has not registered yet");
  return kept[name](...a);
};
module.exports = { register, expect: ask("expect"), settle: ask("settle"), newsPeople: ask("newsPeople") };
