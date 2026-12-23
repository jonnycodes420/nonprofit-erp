// server/db/ddl/builds/2026-12-22-fix84.js · FIX-84 item 6. A BIG JOB'S CARD, CLOSED, STAYS CLOSED.
//
// Additive only, on part7's DDL session. No row is written here.
//
// users.big_jobs_closed: the cards on Home this person closed, as "<card id>:<status>" (server/imports/bigJobs.js
// homeJobs). It was this browser's localStorage, so a card closed on one computer, or in a fresh window, came back.
"use strict";
async function run(pool) {
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS big_jobs_closed JSONB NOT NULL DEFAULT '[]'::jsonb`);
}
module.exports = { run };
