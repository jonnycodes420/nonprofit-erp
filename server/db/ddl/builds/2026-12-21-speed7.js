// server/db/ddl/builds/2026-12-21-speed7.js · SPEED-7 item 2. ROOM TO GIVE'S RANKS, KEPT WHERE A NEW PROCESS CAN READ THEM.
//
// Additive only, on part7's DDL session. No row is written here.
//
// room_rank_store holds one row per org: the Room to give ranks server/wealth/roomCache.js keeps in memory, as the worker
// last worked them out, so a web process that has just started reads them instead of counting the whole org on a request
// (1.3 s at 30,000 people). It is a cache of what roomCache.freshRanks says, never a source:
//   computed_for  the org's day they were worked out for; another day is never read (the whole org is worked out again)
//   snap_xmin     the oldest transaction still running when they were worked out (pg_snapshot_xmin, as text); a read
//                 works out again only the people with a row written at or above it (roomCache.js, as in memory)
//   ranks         {donorId: [rank, held]} for every person holding a row in a table the rank reads; `held` is a bit per
//                 table (roomCache.js SOURCES order), so a person whose last row there is gone is found
// Only the worker writes it (roomCache.warm). A GET reads it and writes nothing. It holds ids and numbers, never a name: an
// erased person is dropped on every read and left out of the next write (their id names no one, SAFE-8), and the row of an
// org that is gone or under the size is deleted by the next warmAll.
"use strict";
async function run(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS room_rank_store (
    org_id TEXT PRIMARY KEY,
    computed_for TEXT NOT NULL,
    snap_xmin TEXT NOT NULL,
    ranks JSONB NOT NULL,
    people INTEGER NOT NULL DEFAULT 0,
    computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
}

module.exports = { run };
