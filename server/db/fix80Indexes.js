// server/db/fix80Indexes.js · FIX-80. THE QUEUE FINDS A PERSON'S WORK, AND AN UNDO FINDS ITS JOBS, WITHOUT A SCAN.
//
//   job_queue_waiting_org   (org_id, priority) WHERE status = 'waiting': the claim asks, per org, whether bulk work
//                           is waiting (one of the org's places is kept for it), and /status asks for the oldest
//                           person-made job, without reading the whole backlog.
//   events_outbox_import    (org_id, payload->>'importId'): an undone import closes its events' waiting jobs
//                           (outbox.closeImport) without reading a week of every org's events.
//
// Built the LIST-5 way, so a deploy never stalls the live site or changes a row: CREATE INDEX CONCURRENTLY on one
// session with a short lock_timeout, started after the schema and NOT awaited, a half-built index dropped and built
// again (concurrentIndex.js), errors logged and never thrown. Until it is built the same SQL reads, only slower.
"use strict";
const { stateOf, buildIndex } = require("./concurrentIndex");

const INDEXES = [
  { name: "job_queue_waiting_org", sql: "ON job_queue (org_id, priority) WHERE status = 'waiting'" },
  { name: "events_outbox_import", sql: "ON events_outbox (org_id, (payload->>'importId')) WHERE payload->>'importId' IS NOT NULL" },
];

async function ensureFix80Indexes(pool) {
  const client = await pool.connect();
  const out = {};
  try {
    await client.query("SET lock_timeout = '1s'");
    await client.query("SELECT pg_advisory_lock(hashtext('fix80-indexes'))");
    for (const ix of INDEXES) {
      try {
        if (await stateOf(client, ix.name)) out[ix.name] = "present";
        else { await buildIndex(client, ix.name, `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${ix.name} ${ix.sql}`); out[ix.name] = "built"; }
      } catch (e) { console.error(`[fix80-indexes] ${ix.name}: ${e.message}`); out[ix.name] = `error: ${e.message}`; }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext('fix80-indexes'))").catch(() => {});
    await client.query("RESET lock_timeout").catch(() => {});
    client.release();
  }
  return out;
}

module.exports = { ensureFix80Indexes, INDEXES };
