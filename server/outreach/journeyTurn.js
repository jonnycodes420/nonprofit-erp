// server/outreach/journeyTurn.js · FIX-166. JOURNEY CHECKS TAKE TURNS, AND ONE THAT WAITS HOLDS NOTHING.
//
// A check of an organization's journeys keeps one database connection for its lock and asks for another each time it opens
// somebody's next step. Enough checks at once kept every connection they may have, each waiting for one more.
//
//   await journeyTurn(orgId, fn)   runs fn when it is this check's turn and it has the organization's lock
//                                  ("journey-sweep:…"), first come first served
//
//   · Never a turn inside a turn, and never that lock without one.
//   · THE LOCK IS TRIED, NEVER WAITED FOR, IN A TURN. The organization's own long check, the worker's hourly one or the old
//     copy of the server during a deploy may have it. The check then gives its place back, pauses, and takes a turn again, so
//     one organization keeps one place at most and never holds up everybody else.
//   · THE CHECK IS NOT ITS REQUEST'S. A person turning a date journey on waits for the check (journeyFieldDate.startNow), and
//     the request's three-second limit used to land between writing somebody's journey and opening its first step.
//   · Its own line, not the receipts' (afterGifts, server/shared/places.js): a check of a large organization can take a while.
//
// THE NUMBER COMES FROM THE POOL: a quarter of what background work may use, so checks leave room for the rest. 10 and 2 make 2.
"use strict";
const { places } = require("../shared/places");
const LIMITS = require("../shared/requestLimits"), HOLD = require("../perf/holders");

const size = (max, reserve) => Math.max(1, Math.floor((max - reserve) / 4));
const PLACES = size(require("../shared/pools").POOL_MAX, LIMITS.RESERVE);
const line = places(PLACES);

async function inTurn(orgId, fn) {
  const { withPinnedLock } = require("../db/query");
  for (let pause = 50; ; pause = Math.min(500, pause * 2)) {
    let had = false, out;
    await line(() => withPinnedLock(`journey-sweep:${orgId}`, async () => { had = true; out = await fn(); }, { wait: false }));
    if (had) return out;
    await new Promise(r => setTimeout(r, pause + Math.floor(Math.random() * 20)));
  }
}
const journeyTurn = (orgId, fn) => LIMITS.outside(() => HOLD.label() ? inTurn(orgId, fn) : HOLD.as("journey check", () => inTurn(orgId, fn)));

module.exports = { journeyTurn, size, PLACES };
