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
//
// SPEED-7 item 2: a process that has just started has nothing kept, and its first look counted the whole org (1.3 s at
// 30,000 people, the first look after every deploy). The worker now keeps the ranks in room_rank_store too (warm(), at its
// boot and every ten minutes, so a new day is worked out there and not on a request), and a process with nothing kept
// starts from that row: the same xmin rule, so only the people changed since the worker's count are worked out again.
// A stored row for another day, or below the org's change floor, is never used. The web never writes the store.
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
const stats = { full: 0, partial: 0, kept: 0, off: 0, stored: 0, warmed: 0 };
const off = () => process.env.ORG_SUMMARY_OFF === "1" || process.env.ROOM_CACHE_OFF === "1";
const storeOff = () => off() || process.env.ROOM_STORE_OFF === "1";
// SPEED-7: an org this size or bigger is kept in room_rank_store by the worker; a smaller one counts in well under 200 ms.
const WARM_MIN = () => Number(process.env.ROOM_WARM_MIN || 5000);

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

// SPEED-7: the stored row as the kept shape, or null when there is none, it is for another day, or the store is off.
async function fromStore(orgId, today) {
  if (storeOff()) return null;
  const [r] = await query(`SELECT computed_for, snap_xmin, ranks FROM room_rank_store WHERE org_id = ?`, [orgId]);
  if (!r || r.computed_for !== today) return null;
  const ranks = new Map(), holders = Object.fromEntries(SOURCES.map(t => [t.tbl, new Set()]));
  for (const [id, [rank, held]] of Object.entries(r.ranks || {})) {
    if (rank > 0) ranks.set(id, rank);
    SOURCES.forEach((t, i) => { if (held & (1 << i)) holders[t.tbl].add(id); });
  }
  stats.stored++;
  return { xmin: r.snap_xmin, today, ranks, holders, fromStore: true };
}

// The kept ranks brought up to date (erased people still in them; roomRanks drops them), or null when this org is not kept.
// `fromStoreOnly`: start from the stored row whatever is kept here, and keep nothing (check(), the truth check).
// `useStore: false`: never start from the stored row (warm(): the worker counts fresh, or from its own memory, so a row
// that is wrong is written over, never carried forward).
async function current(orgId, { fromStoreOnly = false, useStore = true } = {}) {
  const GS = require("../money/giftSummary");
  if (off() || !(await GS.ready(orgId))) return null;
  const [{ x }] = await query(`SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS x`);
  const today = await require("./prospect").today(orgId);
  let k = fromStoreOnly ? null : kept.get(orgId);
  if (k && k.fromStore && !useStore) k = null;   // kept here, but begun from the row: warm() counts fresh
  if ((!k || k.today !== today) && useStore) k = await fromStore(orgId, today);
  if (fromStoreOnly && !k) return null;
  if (k && k.today === today) {
    const st = await require("../orgs/orgSummary").tablesChangedSince(orgId, k.xmin, SOURCES.map(t => t.tbl));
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
        k = { xmin: x, today, ranks, holders, fromStore: !!k.fromStore };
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
  if (fromStoreOnly) return k;
  kept.delete(orgId); kept.set(orgId, k);
  while (kept.size > MAX_ORGS) kept.delete(kept.keys().next().value);
  return k;
}

// SPEED-7 · THE TRUTH CHECK'S PART (tests/lib/surfacesAgree.js roomStore). The ranks a process that has just started would
// read (the worker's stored row, brought up to date by the xmin rule) against a fresh whole-org count: the people whose
// rank differs. Null when the org has no stored row for today. Reads only; keeps nothing.
async function check(orgId) {
  const k = await current(orgId, { fromStoreOnly: true });
  if (!k) return null;
  const gone = await require("./prospect").erasedIds(orgId);
  const fresh = await freshRanks(orgId);
  const off = [...new Set([...k.ranks.keys(), ...fresh.keys()])].filter(id => !gone.has(id) && (k.ranks.get(id) || 0) !== (fresh.get(id) || 0))
    .map(id => [id, k.ranks.get(id) || 0, fresh.get(id) || 0]);
  return { off };
}

async function roomRanks(orgId) {
  const k = await current(orgId);
  if (!k) { stats.off++; return [...(await freshRanks(orgId))]; }
  const gone = await require("./prospect").erasedIds(orgId);
  return [...k.ranks].filter(([id]) => !gone.has(id));
}

// SPEED-7 · THE WORKER KEEPS THE STORE. One org: its ranks counted fresh, or brought up to date from the worker's own memory
// by the same rule (never from the stored row, so a wrong row is written over at the next warm),
// then written whole with the xmin and day they hold for. The erased are left out of what is written.
async function warm(orgId) {
  const k = await current(orgId, { useStore: false });
  if (!k) return false;
  const gone = await require("./prospect").erasedIds(orgId);
  const out = {};
  for (const [id, rank] of k.ranks) if (!gone.has(id)) out[id] = [rank, 0];
  SOURCES.forEach((t, i) => { for (const id of k.holders[t.tbl] || []) if (!gone.has(id)) (out[id] = out[id] || [0, 0])[1] |= 1 << i; });
  await query(`INSERT INTO room_rank_store (org_id, computed_for, snap_xmin, ranks, people, computed_at) VALUES (?, ?, ?, ?::jsonb, ?, NOW())
               ON CONFLICT (org_id) DO UPDATE SET computed_for = EXCLUDED.computed_for, snap_xmin = EXCLUDED.snap_xmin,
                 ranks = EXCLUDED.ranks, people = EXCLUDED.people, computed_at = EXCLUDED.computed_at`,
    [orgId, k.today, k.xmin, JSON.stringify(out), Object.keys(out).length]);
  stats.warmed++;
  return true;
}
// Every org of WARM_MIN people or more (the job "roomRanksWarm", worker only). One org at a time; a failure is logged and
// the next org goes on. A row for an org now under the size is dropped.
async function warmAll() {
  if (storeOff()) return { orgs: 0 };
  const orgs = await require("../core/orgRow").orgsOfSize(query, WARM_MIN());
  let n = 0;
  for (const orgId of orgs) {
    try { if (await warm(orgId)) n++; } catch (e) { console.error("[room-warm]", orgId, e.message); }
  }
  await query(`DELETE FROM room_rank_store WHERE NOT (org_id = ANY(?))`, [orgs]);
  return { orgs: n };
}

// Who may see Room to give is prospect.js's rule; said here too so the Donors sort needs one module.
const canSee = (userId, orgId) => require("./prospect").canSee(userId, orgId);

module.exports = { canSee, roomRanks, freshRanks, warm, warmAll, check, stats, SOURCES, _forget: (orgId) => (orgId ? kept.delete(orgId) : kept.clear()) };
