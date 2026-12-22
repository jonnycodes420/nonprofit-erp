// server/db/ddl/builds/2026-12-21-fix77.js · FIX-77 item 4. WHAT RINGS EACH PERSON'S BELL.
//
// Additive only, on part7's DDL session. No row is written here.
//
// users.bell_prefs: the money notices this person turned OFF in Settings > Notifications, {kind: false}. A kind not
// named is on (server/core/bell.js KINDS). The notices themselves are not stored: the bell reads the gift, the refund,
// the failed charge and the import as they stand now, so one undone, deleted or erased is gone from the bell with it.
"use strict";
async function run(pool) {
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS bell_prefs JSONB NOT NULL DEFAULT '{}'::jsonb`);
}
module.exports = { run };
