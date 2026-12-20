// server/reports/storedServe.js · POOL-2 item 3. A STORED REPORT IS READ, NOT
// COMPUTED ON THE REQUEST.
//
// Load run #86 (11 Dec) and the nightlies after it failed on SYBUNT's p95: 31 of
// its 38 asks were served from the store, and the 7 that found their stored
// answer stale (a gift a moment before) computed the whole report on the
// person's request, 1.9 s each, holding the request's connections while they
// did. A stale answer now does what the brief says: the person reads what is
// stored, told plainly that it is being brought up to date, and the refresh
// runs in the background.
//
// THE BACKGROUND IS THE WORKER'S REFRESH, NEVER A SECOND ONE IN THE WEB. The
// first version recomputed the answer in the web process (orgSummary.computeFresh,
// which runs the route as an in-process request with five places of its own). On
// the branch's nightly load every route got about twice as slow and ten reads
// answered busy: each stale read spawned another web request beside the worker's
// own refresh of the same answers (storedRefresh, queued by every gift and person
// change). So the web only asks for that refresh (storedRefresh.schedule, which
// folds: one waiting per org at most) and reads the store.
//
// A report that is quick to work out (its last computation took QUICK_MS or
// less) waits up to WAIT_FRESH_MS for the worker's refresh to land, reading the
// store twice (one small statement each, no connection held between), so a small
// org on a quiet day reads the new figure, not a note, a moment after a gift. The
// wait is short: at 1.5 s, Three-year and Year over year spent it whole on the
// nightly load, where the worker's refresh is slow, and their p95 rose to 1.55 s.
//
// Served only when today's row is stale because something it reads changed. An
// answer never stored today, or one past its valid_until, is computed as before
// (the worker's refresh recomputes only today's changed rows).
"use strict";
const { query } = require("../../db");

const QUICK_MS = Math.max(0, Number(process.env.STORED_QUICK_MS) || 400);
const WAIT_FRESH_MS = Math.max(0, Number(process.env.STORED_WAIT_FRESH_MS) || 300);
const LOOK_EVERY_MS = 150;
const stats = { stale: 0, waitedFresh: 0, asked: 0 };
const pause = ms => new Promise(r => setTimeout(r, ms).unref());

// The note a stale answer carries, at the front of its JSON object.
function withNote(body, row, job = null) {
  const note = { stale: true, refreshing: true, computedAt: new Date(row.computed_at).toISOString(), ...(job ? { job } : {}),
    sentence: job ? `An ${job === "undo" ? "import is being taken back" : "import is running"}, so these figures are from before it. They come up to date on their own when it finishes.`
      : "These figures are being brought up to date; something changed since they were worked out." };
  const b = String(body).trim();
  if (b[0] !== "{") return b;
  return `{"storedAnswer":${JSON.stringify(note)}` + (b === "{}" ? "}" : "," + b.slice(1));
}

// Called by orgSummary.cached on a miss for a stored report. Answers and returns
// true, or returns false and the route computes as before.
async function serve({ req, res, orgId, key, today }) {
  const [row] = await query(
    `SELECT body, computed_at, ms FROM org_summary
      WHERE org_key = ? AND key = ? AND computed_for = ? AND (valid_until IS NULL OR valid_until > NOW())`,
    [orgId, key, today]);
  if (!row) return false;
  stats.asked++;
  Promise.resolve(require("./storedRefresh").schedule(orgId)).catch(e => console.error("[stored-serve] schedule", e.message));
  const send = (body, how) => { res.set("X-Org-Summary", how); res.type("application/json"); res.send(body); return true; };
  if (row.ms != null && Number(row.ms) <= QUICK_MS) {
    const OS = require("../orgs/orgSummary");
    for (let waited = 0; waited < WAIT_FRESH_MS; waited += LOOK_EVERY_MS) {
      await pause(LOOK_EVERY_MS);
      const hit = await OS.storedNow(orgId, key, today);
      if (hit != null) { stats.waitedFresh++; return send(hit, "refreshed"); }
    }
  }
  stats.stale++;
  // FIX-71: every batch of a big import makes the stored answer old again, so the note stood for the whole import and said
  // only "something changed". While one runs (or is being undone) it says that.
  const busy = await require("../imports/bigJobs").runningNow(query, orgId);
  return send(withNote(row.body, row, busy), "stale");
}

module.exports = { serve, withNote, stats, QUICK_MS, WAIT_FRESH_MS };
