// server/outreach/journeyTurn.js · FIX-166. JOURNEY CHECKS TAKE TURNS, AND ONE THAT WAITS HOLDS NOTHING.
//
// A check of an organization's journeys keeps one database connection for its lock and asks for another each time it opens
// somebody's next step. Enough checks at once kept every connection they may have, each waiting for one more.
//
//   await journeyTurn(orgId, fn)   runs fn when it is this check's turn, first come first served
//
//   · Take the turn BEFORE the lock (withPinnedLock("journey-sweep:…")), and never a turn inside a turn.
//   · One organization has one place at most: its second check waits for its first without taking one, so somebody saving
//     steadily during a long check never holds up everybody else.
//   · Its own line, not the receipts' (afterGifts, server/shared/places.js): a check of a large organization can take a while.
//
// THE NUMBER COMES FROM THE POOL: a quarter of what background work may use, so checks leave room for the rest. 10 and 2 make 2.
"use strict";
const { places } = require("../shared/places");

const size = (max, reserve) => Math.max(1, Math.floor((max - reserve) / 4));
const PLACES = size(require("../shared/pools").POOL_MAX, require("../shared/requestLimits").RESERVE);
const line = places(PLACES), last = new Map();   // organization -> the end of its latest check

function journeyTurn(orgId, fn) {
  const before = last.get(orgId);
  const mine = before ? before.then(() => line(fn)) : line(fn);
  const ended = mine.then(() => {}, () => {});
  last.set(orgId, ended);
  ended.then(() => { if (last.get(orgId) === ended) last.delete(orgId); });
  return mine;
}

module.exports = { journeyTurn, size, PLACES };
