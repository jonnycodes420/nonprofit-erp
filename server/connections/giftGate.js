// server/connections/giftGate.js · FIX-139. ONE GATE: A DOOR ASKS "IS THIS GIFT ALREADY HERE?" AND WRITES IT IN ONE TURN.
//
// Every door asks one rule (sameGift.js findSameGifts) and then writes. Nothing held between the two, so two doors that
// asked together both heard "no" and both wrote: Zeffy and its Stripe history read at once, a donation arriving during a
// read, two people saving the same check. Now the asking and the writing happen inside this gate.
//
// THE GATE IS THE ORGANIZATION AND THE AMOUNT. Two doors can know one person by different things (a record, an email, a
// name), but the rule never matches two different amounts, so the amount is the one thing both always share. Different
// amounts, and different organizations, never wait for each other.
//
// HELD UNTIL THE GIFT'S ROW IS IN, AND NO LONGER. Never while Steward reads from Stripe or another company, sends an email or
// makes a receipt. A door reads what it needs first, then enters. The other doors only look for the row, so recordGift is
// handed `onSaved: leave` and the gate opens at its INSERT, before the totals, the books and the timeline: held for all of
// that, nine gifts of one amount at once used up the 5 seconds at production's distance from its database.
//
// ORDER: IMPORT, THEN GATE, THEN PERSON. An import holds `import:<org>` until its gifts are saved, and nobody can see them
// before that, so a giving source takes that lock first (fileTurn), one gift at a time. It never waits for an import while
// holding the gate: donations of that amount would wait for the whole file. A donation and a person never wait for an import.
//
// WHEN IT ISN'T FREE IN TIME. A donation or a gift somebody is saving is asked about and saved without it, as before this
// existed: money is never lost to the gate. What will be tried again by itself (a giving source, a tool's API call) says
// `must`, and is not written: GateBusy.
//
// The locks are kept on one connection of their own (server/shared/lockKeeper.js), so waiting here never takes one from the
// pool. A new door is caught by scripts/ci/arch-check.js ("gift-gate").
"use strict";
const { take } = require("../shared/lockKeeper");
const Q = require("../db/query");

const WAIT_MS = 5000;                 // a donation, a person
const SOURCE_WAIT_MS = 60000;         // a giving source: nobody is waiting on it
const FILE_WAIT_MS = 10 * 60000;      // an import in the way
const keyOf = (orgId, cents) => `gift-gate:${orgId}:${Math.abs(Math.round(cents))}`;
class GateBusy extends Error { constructor(what) { super(`${what} was not free in time`); this.code = "gate_busy"; } }

async function enter(orgId, cents, { waitMs = WAIT_MS, must = false } = {}) {
  const key = keyOf(orgId, cents);
  // Inside an open transaction the lock is that transaction's own, kept until it commits (as personLock.js): nobody can see
  // what it wrote before then.
  if (Q.inAmbientTransaction()) { await Q.query("SELECT pg_advisory_xact_lock(hashtext(?))", [key]); return () => {}; }
  const leave = await take(key, { waitMs });
  if (leave) return leave;
  if (must) throw new GateBusy("the gift gate");
  console.error(`[gift-gate] org=${orgId}: not free after ${waitMs} ms, so this gift is checked and saved without it`);
  return () => {};
}

// fn(leave): hand `leave` to recordGift as onSaved. Called again at the end, it does nothing.
async function gate(orgId, cents, fn, opts) {
  const leave = await enter(orgId, cents, opts);
  try { return await fn(leave); } finally { leave(); }
}

// For a long handler: it enters at the question and leaves once the gift is saved, with everything it has to do before and
// after outside. However it ends, the gate is let go.
//   const handler = atTheGate(async (req, res, atGate) => { … await atGate.enter(orgId, cents); ask; write; atGate.leave(); … })
const atTheGate = handler => async (a, b) => {
  let leave = null;
  const atGate = { enter: async (orgId, cents, opts) => { leave = await enter(orgId, cents, opts); }, leave: () => { if (leave) leave(); leave = null; } };
  try { return await handler(a, b, atGate); } finally { atGate.leave(); }
};

// The organization's import lock, for one gift of a source (`must`), or for a file import that didn't take it.
async function fileTurn(orgId, fn, { waitMs = FILE_WAIT_MS, must = false } = {}) {
  const leave = await take(`import:${orgId}`, { waitMs });
  if (!leave && must) throw new GateBusy("the import lock");
  try { return await fn(); } finally { if (leave) leave(); }
}

module.exports = { gate, enter, atTheGate, fileTurn, GateBusy, WAIT_MS, SOURCE_WAIT_MS };
