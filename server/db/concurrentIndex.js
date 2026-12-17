// server/db/concurrentIndex.js · FIX-62. ONE WAY TO BUILD AN INDEX IN THE BACKGROUND.
//
// CREATE INDEX CONCURRENTLY that meets its lock_timeout leaves the index behind half built (INVALID): Postgres keeps
// it up to date on every write and never reads it. The three builders each tried again with IF NOT EXISTS, which found
// the broken one, skipped it and reported "built", so it stayed broken until the next boot: gifts_person_money on 6 of
// 8 new databases, and a UNIQUE one would have let its duplicates in. Here a try that timed out drops what it left
// before the next, and "built" is said only of an index Postgres calls valid.
"use strict";

const RETRIES = 20;
const pause = attempt => new Promise(r => setTimeout(r, Math.min(3000, 200 * attempt)));

async function withRetry(client, sql, params) {
  for (let attempt = 1; ; attempt++) {
    try { return await client.query(sql, params); }
    catch (e) {
      if (e.code !== "55P03" || attempt >= RETRIES) throw e;   // lock_not_available
      await pause(attempt);
    }
  }
}

// true: valid · false: half built · null: not there
async function stateOf(client, name) {
  const [r] = (await client.query(
    `SELECT i.indisvalid FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid
      WHERE c.relname = $1 AND c.relnamespace = 'public'::regnamespace`, [name])).rows;
  return r ? r.indisvalid : null;
}

// `sql` is the whole CREATE [UNIQUE] INDEX CONCURRENTLY statement. The session has its lock_timeout set.
async function buildIndex(client, name, sql) {
  for (let attempt = 1; ; attempt++) {
    const state = await stateOf(client, name);
    if (state === true) return;
    if (state === false) await withRetry(client, `DROP INDEX CONCURRENTLY IF EXISTS ${name}`);
    try { await client.query(sql); }
    catch (e) {
      if (e.code !== "55P03" || attempt >= RETRIES) throw e;
      await pause(attempt);
      continue;
    }
    if (await stateOf(client, name)) return;
    if (attempt >= RETRIES) throw new Error("still half built");
  }
}

module.exports = { withRetry, stateOf, buildIndex };
