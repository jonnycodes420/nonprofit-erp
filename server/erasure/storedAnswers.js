// server/erasure/storedAnswers.js · FIX-62. AN ANSWER WORKED OUT BEFORE AN ERASURE IS NEVER STORED AFTER IT.
//
// Steward keeps worked-out answers (stored_insights and its parts, org_summary) that carry
// people's names. erasePerson deletes them, but one being worked out at that moment had already
// read the name, and wrote it back after the delete: trust2-erase found the erased name in
// stored_insights.body on CI (8 Dec). Three steps close it:
//   mark()      the writer notes the database's snapshot before it reads a row.
//   noteErase() the erasure, in its own transaction, writes its transaction id on the org's
//               org_changes_floor row (erased_xid; two erasures take turns on that row).
//   MAY_STORE   the writer's INSERT stores nothing unless its snapshot could already see the last
//               erasure. It takes the org's shared lock, and sweep() (once the erasure has
//               committed) takes it alone before deleting again, so a write already under way
//               lands first and is swept.
// The snapshot is compared with the erasure itself, not with the oldest transaction running: a long
// import anywhere would hold that back, and no answer of this org could be stored until it ended.
"use strict";

const lockKey = orgId => `stored-answers:${orgId}`;
const mark = async query => (await query(`SELECT pg_current_snapshot()::text AS x`))[0].x;

// SQL for a writer's WHERE; its values are args(orgId, mark), in order.
const MAY_STORE = `(SELECT pg_advisory_xact_lock_shared(hashtext(?::text))::text) IS NOT NULL
               AND COALESCE((SELECT pg_visible_in_snapshot(erased_xid, ?::pg_snapshot) FROM org_changes_floor WHERE org_key = ?::text AND erased_xid IS NOT NULL), TRUE)`;
const args = (orgId, m) => [lockKey(orgId), m, orgId];

// Inside the erasure's transaction.
async function noteErase(client, orgId) {
  await client.query(`INSERT INTO org_changes_floor (org_key, xid, erased_xid) VALUES ($1, '0'::xid8, pg_current_xact_id())
    ON CONFLICT (org_key) DO UPDATE SET erased_xid = EXCLUDED.erased_xid`, [orgId]);
}

// After the erasure has committed. `forgetInsights(step)` is the erasure's own delete of the stored
// insights, run a second time: their tables are named in one place (server/donors/personData.js).
async function sweep(withTransaction, orgId, forgetInsights) {
  return withTransaction(async client => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [lockKey(orgId)]);
    await client.query(`DELETE FROM org_summary WHERE org_key = $1`, [orgId]);
    // FIX-65: a table not built on this database yet holds nothing to forget (the erasure's own step passes it over too);
    // it answered 500 after the erasure had committed.
    await forgetInsights(async (sql, args) => {
      await client.query("SAVEPOINT f");
      try { const r = await client.query(sql, args); await client.query("RELEASE SAVEPOINT f"); return r; }
      catch (e) { await client.query("ROLLBACK TO SAVEPOINT f"); if (e.code === "42P01") return { rows: [], rowCount: 0 }; throw e; }
    });
  });
}

module.exports = { mark, MAY_STORE, args, noteErase, sweep };
