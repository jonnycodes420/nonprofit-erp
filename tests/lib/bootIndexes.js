// tests/lib/bootIndexes.js · FIX-65. WAIT FOR THE BOOT'S BACKGROUND INDEXES BEFORE TOUCHING A TABLE'S LOCKS.
//
// A server that boots on a fresh database answers /ready and then builds its background indexes with CREATE INDEX
// CONCURRENTLY (server/db/list5Indexes.js, scale4Indexes.js; boot never waits for them). A CONCURRENTLY build holds
// gifts' SHARE UPDATE EXCLUSIVE lock and waits for every older snapshot to end. A statement that holds a snapshot and
// then asks for that same lock (a whole-database ANALYZE reaching gifts, ALTER TABLE ... SET, TRUNCATE) waits for the
// build, which waits for it: Postgres kills one of them as a deadlock. insights2-off-request's ANALYZE after its seed
// was that statement ("deadlocked once while its setup seeded data", SIGNALS-1; pg.log 16 Dec 04:31, ANALYZE gifts vs
// CREATE INDEX CONCURRENTLY gifts_person_money). Product code is not hurt: the build retries, and nothing in the app
// takes that lock. A suite that does should call this first.
"use strict";
const { testNow } = require("../clock");
const NAMES = [...require("../../server/db/list5Indexes").INDEXES, ...require("../../server/db/scale4Indexes").INDEXES].map(i => i.name);

// `query(sql, params)` returns rows on the suite's database. Resolves when every boot index is valid and no
// CONCURRENTLY build is running there; throws after `timeoutMs`.
async function untilBootIndexes(query, { timeoutMs = 120000 } = {}) {
  const until = testNow() + timeoutMs;
  for (;;) {
    const [r] = await query(
      `SELECT (SELECT COUNT(*)::int FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid
                WHERE c.relname = ANY($1) AND c.relnamespace = 'public'::regnamespace AND i.indisvalid) AS valid,
              (SELECT COUNT(*)::int FROM pg_stat_progress_create_index p WHERE p.datname = current_database()) AS building`, [NAMES]);
    if (r.valid === NAMES.length && r.building === 0) return;
    if (testNow() > until) throw new Error(`the boot's background indexes were not built in ${timeoutMs} ms: ${JSON.stringify(r)} of ${NAMES.length}`);
    await new Promise(res => setTimeout(res, 250));
  }
}

module.exports = { untilBootIndexes, NAMES };
