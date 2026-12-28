// JOBS-1 · THE TWO SCORES (ENGAGE-1), RECOMPUTED ON THE QUEUE.
//
// SCORES-1. A change asks for the people it touched to be rescored
// (`schedule(orgId, donorIds)`), against the org's stored population
// (engagement.js "THE STORED POPULATION"): one to three rows, never the org. A
// request with no people (`donorIds` null: an import's end, a door that cannot
// name who changed) asks for the full pass, which writes only changed rows.
//
// THE FOLD. One job per org, key `scores:<org>`. While one waits, a new request
// is folded into it (its people added, or "full" set) instead of adding a job;
// while one runs, the request makes the one waiting job, which is "run again
// once". Ten gifts in a minute are one or two runs, never ten. A full request
// waits SCORE_IMPORT_DEBOUNCE_MS after the latest one (an import's chunks keep
// pushing it back), at most SCORE_FULL_MAX_WAIT_MS after the first, so an
// import queues one full pass at its end, not one per chunk.
//
// Idempotent: both runs upsert, and only rows that changed.
"use strict";
const JQ = require("../../jobs/jobQueue");
const OUTBOX = require("../../shared/outbox");
const { query } = require("../../../db");
const { withPinnedLock } = require("../../db/query");
const CARRY = require("../../jobs/carryOver");

const DEBOUNCE_MS = () => Number(process.env.SCORE_DEBOUNCE_MS || 3000);
const FULL_DEBOUNCE_MS = () => Number(process.env.SCORE_IMPORT_DEBOUNCE_MS || 20000);
const FULL_MAX_WAIT_MS = () => Number(process.env.SCORE_FULL_MAX_WAIT_MS || 10 * 60 * 1000);
const MAX_PEOPLE = CARRY.MAX_PEOPLE;   // more people than this in one wait is a full pass (FIX-149: one number, one rule)

// A change rescores the people it touched, against the stored population.
// FIX-145 · THE TWO KINDS TAKE TURNS. The full pass reads the whole org, works
// the scores out, then writes them. Without a turn, this ran inside that and the
// pass then wrote what it had read earlier over the newer score (or deleted a new
// person's, or brought back a trashed one's). So both hold `donor_scores:<org>`
// from their first read to their last write. Taken: this never waits for it (a
// lane would sit idle); its people go back on the queue and are read fresh next
// time. If they could not be queued, throw, so this job itself is tried again.
// ONE CONNECTION: the lock and the work share it, and the queue is asked after it
// is given back. Holding one for the lock while asking for another, as many of
// these as the pool has connections waited for each other for good, and every
// other background job with them (24 orgs, 6 lanes, 5 connections).
async function recomputePeople(orgId, donorIds) {
  const [o] = await query("SELECT id, timezone FROM orgs WHERE id=?", [orgId]);
  if (!o) return null;
  const today = require("../../../shared/numbers/orgTime").orgToday(o);
  const r = await withPinnedLock(`donor_scores:${orgId}`,   // FIX-149: the one helper for it
    () => require("../../insights/engagement").recomputePeopleScores(query, orgId, today, donorIds), { wait: false });
  if (r && r.skipped && !(await schedule(orgId, donorIds))) throw new Error("the org is being rescored, and these people could not be queued again");
  return r;
}

JQ.handle("handler:scores", async (p) => {
  const ids = Array.isArray(p && p.donorIds) ? p.donorIds : [];
  if (p.full || !ids.length) return OUTBOX.dep("recomputeScoresForOrg")(p.orgId, { wait: false });
  return recomputePeople(p.orgId, ids);
});

// The people a write names: the person in its path (/donors/:id/...), and the
// ids in its body. A write that names nobody is left to the after-change step
// its route calls, and to the six-hour pass.
const BODY_IDS = ["donor_id", "donorId", "person_id", "personId", "relatedDonorId", "primaryId", "secondaryId"];
function idsOfRequest(req) {
  const ids = [];
  const m = /^\/donors\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(req.path || "");
  if (m && !/^(import|merge|bulk|export)/.test(m[1])) ids.push(m[1]);
  const b = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  for (const k of BODY_IDS) if (typeof b[k] === "string" && b[k]) ids.push(b[k]);
  for (const k of ["donorIds", "donor_ids"]) if (Array.isArray(b[k])) ids.push(...b[k].filter(x => typeof x === "string").slice(0, MAX_PEOPLE));
  return ids;
}

// Fold into the waiting job, if there is one. Returns its id, or null.
async function fold(orgId, ids, full, laterMs) {
  const rows = await query(
    `UPDATE job_queue w SET
        payload = ${CARRY.RULES["handler:scores"].merge("w.payload", "a.ask")},   -- FIX-149: as a job that goes back does
        run_after = CASE WHEN ?::boolean
          THEN GREATEST(w.run_after, LEAST(NOW() + (?::int * INTERVAL '1 millisecond'), w.created_at + (?::int * INTERVAL '1 millisecond')))
          ELSE w.run_after END
       FROM (SELECT ?::jsonb AS ask) a
      WHERE w.key = ? AND w.status = 'waiting' RETURNING w.id`,
    [full, laterMs, FULL_MAX_WAIT_MS(), JSON.stringify({ orgId, full, donorIds: ids }), `scores:${orgId}`]);
  return rows.length ? rows[0].id : null;
}

// Ask for a recompute. `donorIds` null (or empty) asks for the full pass.
// Resolves when the ask is on the queue; never throws.
async function schedule(orgId, donorIds = null, { laterMs = null } = {}) {
  if (!orgId) return null;
  const ids = [...new Set((donorIds || []).filter(x => typeof x === "string" && x))];
  const full = !ids.length;
  const wait = laterMs != null ? laterMs : full ? FULL_DEBOUNCE_MS() : DEBOUNCE_MS();
  try {
    for (let i = 0; i < 3; i++) {
      const folded = await fold(orgId, ids, full, wait);
      if (folded) return folded;
      const id = await JQ.enqueue({ name: "handler:scores", orgId, key: `scores:${orgId}`,
        payload: { orgId, full: full || ids.length > MAX_PEOPLE, donorIds: ids.slice(0, MAX_PEOPLE) }, runAfterMs: wait });
      if (id) return id;   // null: another ask made the waiting job a moment ago; fold into it
    }
  } catch (e) { console.error("[scores] enqueue:", e.message); }
  return null;
}

module.exports = { schedule, idsOfRequest, recomputePeople };
