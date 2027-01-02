// server/insights/personAsk.js · ONE-MOVE-1 item 1. ONE ASK PER PERSON, THE SAME ON EVERY SCREEN.
//
// 27 Nov: Home said "Ask $50,000: largest gift $50,000, last 3 averaged $25,000" for a lapsing
// $10,000 donor while her profile's Next move said "No money ask", and the Giving tab said
// "Suggested one-time ask: $50,000". Three engines: the Insights deck (Home, the Activity
// banner), engagement.suggestedAsk (the Giving tab, /threads rows) and profileStatus's ladder.
//
// Now the ask is the person's one move's ask (insights.js nextMoveFor, the lead Home shows),
// read from the stored Insights once per call. A move that asks no money (Planned) says so
// and gives no amount. Only a person with no move falls back to engagement.suggestedAsk,
// which also keeps the monthly ask ("ask about monthly giving") it alone sizes.
"use strict";
const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const mayAsk = lazy(() => require("../../shared/numbers/mayAsk"));
const requestMoves = lazy(() => require("./requestMoves"));
const D = require("./insightsData");
const { noAskYet, isMarked } = require("../../shared/numbers/mayAsk"), { markOf } = require("../../shared/numbers/holdWords");
const TF = require("./thankFirst");

// The move's ask in engagement.suggestedAsk's shape, so every screen can show either.
function askOfMove(move) {
  const a = move && move.item && move.item.how && move.item.how.ask;
  if (!a) return null;
  if (a.cents == null) return { askCents: null, noAsk: true, sentence: a.words, rule: a.rule, monthly: false, from: "move", kind: move.kind };
  return { askCents: a.cents, sentence: a.words, rule: a.rule, monthly: false, from: "move", kind: move.kind, gift: a.gift || null };
}

// FRESH-5 (W-1112-Volunteers-01X): the people whose own change came after the stored answer was taken.
// A pledge deleted left "Suggested one-time ask: $1,875 · Collect $1,875: the pledge as promised" on the
// profile for 4 s on staging: the move was read from the Insights built before the delete, and a
// production read never waits for the rebuild. While the answer is stale, such a person has no stored
// move; the caller's fallback (engagement.suggestedAsk, read from their rows now) answers until the
// rebuild lands. Every write to a person goes through the after-change step, which logs an event here.
async function changedSince(query, orgId, donorIds, since) {
  if (!since || !donorIds.length) return new Set();
  const rows = await query(
    `SELECT DISTINCT x.id FROM events_outbox e, unnest(e.donor_ids) AS x(id)
      WHERE e.org_id = ? AND e.donor_ids && ?::text[] AND e.created_at >= ?::timestamptz AND x.id = ANY(?::text[])`,
    [orgId, donorIds, since, donorIds]);
  return new Set(rows.map(r => r.id));
}

// FIX-232: everybody a person's stored unit and move were worked out from.
const countedFor = (r, id) => { const u = r.unitOf(id), m = r.moveOf(id); return [...new Set([...((u && u.ids) || []), ...((m && m.item && m.item.ids) || [])])]; };

// donorId -> the ask (or null), for several people, from one read of the org's Insights.
// `result`: an answer already in hand (suggestCheck.js computes one and stores nothing), read in place of the stored one.
async function asksFor(query, orgId, donorIds, asOf, { result = null, apart = null, ...opts } = {}) {
  const out = new Map();
  const got = result ? { result: require("./peopleParts").fromWhole(result, donorIds) } : await D.insightsForPeople(orgId, asOf, donorIds).catch(() => ({ preparing: true }));
  const holds = mayAsk().holdsFor(query, orgId, donorIds, asOf, apart);
  if (got.preparing || !got.result) { const h = await holds; for (const [id, hold] of h) out.set(id, { move: null, ask: noAskYet(hold, markOf(h, id)), hold, mark: markOf(h, id) }); return { preparing: true, asks: out }; }
  const moved = got.stale ? await changedSince(query, orgId, donorIds, got.builtFrom || got.builtAt).catch(() => new Set(donorIds)) : new Set();
  // HONEST-15: somebody who may not be asked today has no ask here, whatever the stored answer says; the screen says why.
  const held = await holds;
  // FIX-85: Drift and an event's guests are moves Home makes when it is read; a person with no stored move may have one of those
  const late = await requestMoves().requestMoves(query, orgId, donorIds.filter(id => !moved.has(id)), asOf, opts).catch(e => { console.error("[person ask] today's moves:", e.message); return new Map(); });
  // FIX-232: somebody read on their own has only the moves that are theirs alone
  const far = apart && await apart.andCounted(new Map(donorIds.map(id => [id, countedFor(got.result, id)])));
  const alone = (id, m) => (m && far && far.has(id) && ((m.item && m.item.ids) || []).some(x => x !== id) ? null : m);
  const today = (id, hold) => { const m = alone(id, late.get(id)); return m && TF.allowed(m.kind, hold) ? m : null; };
  // NEWYEAR-1: a stored card that is no move on Home's deck (records to link) gives way to one of today's that is, as nextMoveOf does
  const stored = (id, hold) => { const m = alone(id, got.result.moveOf(id)); return m && !require("./insights").onDeck(m.kind) ? today(id, hold) || m : m; };
  for (const id of donorIds) {
    const hold = held.get(id);
    if (hold) { 
      const hm = moved.has(id) ? null : stored(id, hold), stands = hm && (hold === "wait" || hold === "asked" || hold === "coming" || isMarked(hold)) && TF.allowed(hm.kind, hold) ? hm : hold === "check" || hold === "thank" ? null : today(id, hold);   // a pledge still collects, the impact note still stands
      const a = askOfMove(stands);
      out.set(id, { move: TF.markedMove(stands, markOf(held, id)), ask: a ? (isMarked(hold) && !a.noAsk ? { ...a, collect: true } : a) : noAskYet(hold, markOf(held, id)), hold, mark: markOf(held, id) });   // FIX-159: `collect`: a pledge already made, never called an ask
      continue;
    }
    if (moved.has(id)) continue;
    const m = stored(id, null) || today(id, null);
    if (m && m.kind === "thank") continue;   // thanked since the answer was stored
    if (m) out.set(id, { move: m, ask: askOfMove(m) });
  }
  return { preparing: false, asks: out };
}

// One person: the move's ask, else engagement's (the same call the screens made before).
async function askFor(query, orgId, donorId, asOf, fallback, apart = null) {
  const { asks } = await asksFor(query, orgId, [donorId], asOf, { apart });
  const hit = asks.get(donorId);
  if (hit) return { ...hit, fromMove: true };
  return { move: null, ask: fallback ? await fallback() : null, fromMove: false };
}

module.exports = { asksFor, askFor, askOfMove, changedSince, countedFor };
