// roomCache.js · SPEED-6 item 6. ROOM TO GIVE FOR THE WHOLE ORG IS WORKED OUT ONCE AND KEPT, AND ONLY THE PEOPLE WHOSE
// FACTS CHANGED ARE WORKED OUT AGAIN.
//
// Sorting Donors by Room to give needs every person's rank (prospect.roomToGive over the whole org: every gift, score,
// monthly gift, event, volunteer hour and screening). At 30,000 people that was over 10 s and refused on main. The ranks
// are kept here per org with `xmin`, the oldest transaction still running when they were worked out; anything that was
// not yet visible to them has a transaction id at or above it. On the next look:
//   - a new day, or an org whose change rows (org_changes, server/orgs/orgSummary.js) were trimmed above xmin: everything
//     is worked out again, as before;
//   - change rows at or above xmin from tables the rank reads: for each such table, the people with a row written since
//     xmin (gifts: the summary row stamped `touched`, which the gifts triggers stamp on every change to a column the rank
//     reads, 2026-12-20-speed6.js ROOM_ONLY; the others: the row's own xmin), and anyone whose last row there is gone,
//     are worked out again with main's own per-person path; the rest are kept;
//     (a row stamped by no transaction was last changed before the stamp existed, so before any kept ranks: not changed);
//   - nothing: the kept ranks, with xmin moved up to now (every transaction still running is at or above it).
// The erased are dropped on every read. A person's rank is the same number whichever way it was reached
// (tests/gift-summary.test.js §room compares the kept ranks with a fresh whole-org count after each kind of change).
"use strict";
const { query } = require("../../db");

// Every table the rank reads, with the column naming its person and how a changed row is found. Gifts: the summary row's
// `touched` stamp (a deleted gift leaves no row of its own). The rest: the row's own xmin, the transaction that wrote
// that version of it, newer than the kept ranks' xmin (age() of both, read in one statement, so one base).
const SOURCES = [
  { tbl: "gifts", from: "donor_gift_summary", col: "donor_id", changed: "COALESCE(touched >= ?::xid8, false)" },
  ...[["donor_scores", "donor_id"], ["recurring_subscriptions", "donor_id"], ["event_attendees", "donor_id"], ["volunteer_shifts", "person_id"], ["screening_results", "donor_id"]]
    .map(([tbl, col]) => ({ tbl, from: tbl, col, changed: "bool_or(age(xmin) <= age((?::xid8::text::numeric % 4294967296)::text::xid))" })),
];
const MAX_ORGS = 50;      // the orgs kept at once, least recently read dropped first
const REDO_MAX = 2000;    // more changed people than this, and the whole org is worked out again
const kept = new Map();
const stats = { full: 0, partial: 0, kept: 0, off: 0 };
const off = () => process.env.ORG_SUMMARY_OFF === "1" || process.env.ROOM_CACHE_OFF === "1";

// [[donorId, rank]] for every person with rank > 0, from the whole org at once (main's path).
async function freshRanks(orgId) {
  const room = await require("./prospect").roomToGive(orgId);
  const out = new Map();
  for (const [id, a] of room) if (a.rank > 0) out.set(id, a.rank);
  return out;
}
async function someRanks(orgId, ids) {
  const room = await require("./prospect").roomToGive(orgId, ids);
  const out = new Map();
  for (const [id, a] of room) if (a.rank > 0) out.set(id, a.rank);
  return out;
}
// The people holding a row in one source, and which of them changed since xmin (none asked when xmin is null).
async function holdersOf(src, orgId, xmin) {
  const rows = await query(`SELECT ${src.col} AS id, ${xmin ? src.changed : "false"} AS t
                              FROM ${src.from} WHERE org_id = ? AND ${src.col} IS NOT NULL ${src.from === src.tbl ? `GROUP BY ${src.col}` : ""}`,
    xmin ? [xmin, orgId] : [orgId]);
  const ids = new Set(), changed = new Set();
  for (const r of rows) { ids.add(r.id); if (r.t) changed.add(r.id); }
  return { ids, changed };
}

async function roomRanks(orgId) {
  const GS = require("../money/giftSummary");
  if (off() || !(await GS.ready(orgId))) { stats.off++; return [...(await freshRanks(orgId))]; }
  const [{ x }] = await query(`SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS x`);
  const today = await require("./prospect").today(orgId);
  let k = kept.get(orgId);
  if (k && k.today === today) {
    const [st] = await query(`SELECT COALESCE((SELECT f.xid FROM org_changes_floor f WHERE f.org_key = ?), '0'::xid8) > ?::xid8 AS below,
        ARRAY(SELECT DISTINCT c.tbl FROM org_changes c WHERE c.org_key = ? AND c.xid >= ?::xid8 AND c.tbl = ANY(?)) AS tbls`,
      [orgId, k.xmin, orgId, k.xmin, SOURCES.map(t => t.tbl)]);
    if (st.below) k = null;
    else if (st.tbls.length) {
      const holders = { ...k.holders }, redo = new Set();
      for (const src of SOURCES.filter(t => st.tbls.includes(t.tbl))) {
        const h = await holdersOf(src, orgId, k.xmin);
        for (const id of h.changed) redo.add(id);
        for (const id of k.holders[src.tbl]) if (!h.ids.has(id)) redo.add(id);
        holders[src.tbl] = h.ids;
      }
      if (redo.size > REDO_MAX) k = null;
      else {
        const ranks = new Map(k.ranks);
        for (const id of redo) ranks.delete(id);
        if (redo.size) for (const [id, r] of await someRanks(orgId, [...redo])) ranks.set(id, r);
        k = { xmin: x, today, ranks, holders };
        stats.partial++;
      }
    } else { k = { ...k, xmin: x }; stats.kept++; }
  } else k = null;
  if (!k) {
    const holders = {};
    for (const src of SOURCES) holders[src.tbl] = (await holdersOf(src, orgId, null)).ids;
    k = { xmin: x, today, ranks: await freshRanks(orgId), holders };
    stats.full++;
  }
  kept.delete(orgId); kept.set(orgId, k);
  while (kept.size > MAX_ORGS) kept.delete(kept.keys().next().value);
  const gone = new Set((await query(`SELECT id FROM donors WHERE org_id = ? AND erased_at IS NOT NULL`, [orgId])).map(r => r.id));
  return [...k.ranks].filter(([id]) => !gone.has(id));
}

module.exports = { roomRanks, freshRanks, stats, _forget: (orgId) => (orgId ? kept.delete(orgId) : kept.clear()) };
