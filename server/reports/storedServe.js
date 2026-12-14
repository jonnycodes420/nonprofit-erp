// server/reports/storedServe.js · POOL-2 item 3. A STORED REPORT IS READ, NOT
// COMPUTED ON THE REQUEST.
//
// Load run #86 (11 Dec) and the nightlies after it failed on SYBUNT's p95: 31 of
// its 38 asks were served from the store, and the 7 that found their stored
// answer stale (a gift a moment before) computed the whole report on the
// person's request, 1.9 s each, holding the request's connections while they
// did. A stale answer now does what the brief says: the person reads what is
// stored, told plainly that it is being brought up to date, and the refresh
// runs in the background (requestLimits.outside: no place of the request's, no
// limit, never cancelled with it), one per answer at a time.
//
// Two cases wait for that background refresh instead of answering at once:
//   · a report that is quick to work out (its last computation took QUICK_MS
//     or less) waits up to WAIT_FRESH_MS for it, so a small org reads the new
//     figure, not a note, a moment after a gift;
//   · an ask that has never been stored has nothing to show, so it waits for
//     its first computation (under the request's own limit).
// The request itself holds no connection while it waits.
"use strict";
const { query } = require("../../db");
const LIMITS = require("../shared/requestLimits");
const HOLD = require("../perf/holders");

const QUICK_MS = Math.max(0, Number(process.env.STORED_QUICK_MS) || 400);
const WAIT_FRESH_MS = Math.max(0, Number(process.env.STORED_WAIT_FRESH_MS) || 1500);
const running = new Map();   // `${org}|${key}` -> the refresh in flight
const stats = { stale: 0, waitedFresh: 0, firstComputes: 0, refreshes: 0 };

// The refresh, in the background: through the route itself (orgSummary.computeFresh), stored as it lands.
function refresh(orgId, key, path) {
  const id = `${orgId}|${key}`;
  if (running.has(id)) return running.get(id);
  const OS = require("../orgs/orgSummary");
  const p = LIMITS.outside(() => HOLD.as("stored report refresh", () => OS.computeFresh({ org_key: orgId, path, user_id: null })))
    .then(r => { stats.refreshes++; return r && r.status === 200 ? r : null; }, e => { console.error("[stored-serve] refresh", e.message); return null; })
    .finally(() => running.delete(id));
  running.set(id, p);
  return p;
}
const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(undefined), ms).unref())]);

// The note a stale answer carries, at the front of its JSON object.
function withNote(body, row) {
  const note = { stale: true, refreshing: true, computedAt: new Date(row.computed_at).toISOString(),
    sentence: "These figures are being brought up to date; something changed since they were worked out." };
  const b = String(body).trim();
  if (b[0] !== "{") return b;
  return `{"storedAnswer":${JSON.stringify(note)}` + (b === "{}" ? "}" : "," + b.slice(1));
}

// Called by orgSummary.cached on a miss for a stored report. Answers and returns
// true, or returns false and the route computes as before (a refresh the
// background could not do: no admin to compute as).
async function serve({ req, res, orgId, key }) {
  const [row] = await query(
    `SELECT body, computed_at, ms FROM org_summary WHERE org_key = ? AND key = ? AND computed_for >= ? ORDER BY computed_at DESC LIMIT 1`,
    [orgId, key, new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10)]);
  const fresh = refresh(orgId, key, req.originalUrl);
  const send = (r, how) => { res.set("X-Org-Summary", how); res.type("application/json"); res.send(r.body); return true; };
  if (!row) {
    stats.firstComputes++;
    const r = await within(fresh, LIMITS.live() ? LIMITS.live().limitMs : 30000);
    return r ? send(r, "first") : false;
  }
  if (row.ms != null && Number(row.ms) <= QUICK_MS) {
    const r = await within(fresh, WAIT_FRESH_MS);
    if (r) { stats.waitedFresh++; return send(r, "refreshed"); }
  }
  stats.stale++;
  res.set("X-Org-Summary", "stale");
  res.type("application/json");
  res.send(withNote(row.body, row));
  return true;
}

module.exports = { serve, refresh, withNote, stats, QUICK_MS, WAIT_FRESH_MS };
