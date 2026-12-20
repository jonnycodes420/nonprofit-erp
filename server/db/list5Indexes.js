// server/db/list5Indexes.js · LIST-5. THE DONORS LIST OPENS FAST.
//
// The list's default order is Lifetime (shared/numbers/lifetime.js LIFETIME),
// and choosing the first page sums every person's gifts in the org: one probe
// of gifts per person. With the columns that sum reads inside the index, each
// probe is answered from the index alone (no visit to the gift rows), so the
// same rule, the same SQL and the same answer cost about a third less at 10,000
// people. The gift count (giftCount.js) and Lifetime on the profile read the
// same columns and gain the same way.
//
//   gifts_person_counts  (org_id, donor_id) INCLUDE every column MONEY / GIFT / KEPT / AFTER_IMPORT reads
//
// SPEED-5: it was gifts_person_money, without amount_asked_at and amount_confirmed_at. FIX-66 (18 Dec) made every total
// also ask whether a gift is confirmed, so from that day the index could answer none of them and each org-wide sum went
// back to the gift rows (the Donors list, its counts and LYBUNT; the nightly load went red that night). An index can't
// gain a column, so this is a new one; the old is dropped once this is valid. tests/list5-fast-list.test.js §0 fails
// when the counting rule reads a column the index doesn't hold.
//
// HOW IT IS BUILT, SO A DEPLOY NEVER STALLS THE LIVE SITE OR CHANGES A ROW:
// - Additive only, CREATE INDEX CONCURRENTLY IF NOT EXISTS, outside any
//   transaction, on one session with lock_timeout; a busy lock waits and tries again.
// - Started after the schema and NOT awaited: boot never waits for it. Until
//   it is built the list reads exactly as before, only slower.
// - A half-built (INVALID) index from an interrupted build is dropped and built again.
// - Errors are logged, never thrown.
"use strict";

const INDEXES = [
  { name: "gifts_person_counts", table: "gifts", replaces: "gifts_person_money",
    sql: "(org_id, donor_id) INCLUDE (amount, type, date, scheduled_on, import_id, refunded_in_full, amount_asked_at, amount_confirmed_at)" },
  // LOAD-2: Fundraising's Recent gifts read every gift the org has to show eight; they are now the first eight of this.
  { name: "gifts_recent", table: "gifts", sql: "(org_id, date DESC NULLS LAST, created_at DESC NULLS LAST, id DESC)" },
  // LOAD-2: a profile's "gifts in their honor" read every gift the org has; few gifts name anyone.
  { name: "gifts_tribute_person", table: "gifts", sql: "(org_id, tribute_donor_id) WHERE tribute_donor_id IS NOT NULL" },
];

// SPEED-5 · AN INDEX ANSWERS ALONE ONLY WHERE THE TABLE HAS BEEN VACUUMED. Postgres's own setting waits until a fifth of a
// table is new before it does (36,000 gifts at 180,000), so after a large import the sums above kept visiting the gift
// rows for weeks. gifts is vacuumed once 2% of it is new, or 5% changed. A setting on the table: no row is touched.
const VACUUM_AT = ["autovacuum_vacuum_insert_scale_factor=0.02", "autovacuum_vacuum_scale_factor=0.05"];
async function vacuumSooner(client) {
  const [r] = (await client.query(`SELECT COALESCE(reloptions, '{}') AS o FROM pg_class WHERE oid = 'public.gifts'::regclass`)).rows;
  if (VACUUM_AT.every(v => r.o.includes(v))) return "present";
  await withRetry(client, `ALTER TABLE gifts SET (${VACUUM_AT.join(", ")})`);
  return "set";
}

const LOCK_TIMEOUT = "1s";
const { stateOf, buildIndex, withRetry } = require("./concurrentIndex");   // FIX-62: a timed-out try is cleared before the next

async function ensureList5Indexes(pool) {
  const client = await pool.connect();
  const out = {};
  try {
    await client.query(`SET lock_timeout = '${LOCK_TIMEOUT}'`);
    // One booting instance builds it; a second one waits, then finds it built.
    await client.query("SELECT pg_advisory_lock(hashtext('list5-indexes'))");
    for (const ix of INDEXES) {
      try {
        if (await stateOf(client, ix.name)) out[ix.name] = "present";
        else {
          await buildIndex(client, ix.name, `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${ix.name} ON ${ix.table} ${ix.sql}`);
          out[ix.name] = "built";
        }
        // SPEED-5: the one it takes over from goes only now, when this one is valid: a read always has one of them.
        if (ix.replaces && (await stateOf(client, ix.replaces)) !== null) await withRetry(client, `DROP INDEX CONCURRENTLY IF EXISTS ${ix.replaces}`);
      } catch (e) {
        console.error(`[list5-indexes] ${ix.name}: ${e.message}`);
        out[ix.name] = `error: ${e.message}`;
      }
    }
    out.vacuum = await vacuumSooner(client).catch(e => { console.error(`[list5-indexes] vacuum: ${e.message}`); return `error: ${e.message}`; });
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext('list5-indexes'))").catch(() => {});
    await client.query("RESET lock_timeout").catch(() => {});
    client.release();
  }
  return out;
}

module.exports = { ensureList5Indexes, INDEXES };
