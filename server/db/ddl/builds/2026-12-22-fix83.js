// server/db/ddl/builds/2026-12-22-fix83.js · FIX-83 item 3. A GIFT AS THE IMPORT WROTE IT.
//
// Additive only, on part7's DDL session. No row is written here.
//
// import_file_rows.was_*: what Steward held for this file row when its import finished, read back from the gift itself in
// the import's own transaction (server/imports/migrations/keepRows.js). The verification sheet sets these beside the old
// system, so a gift edited, refunded or deleted afterwards is information under the sheet and never moves a line on it. A
// row from before this build has none, and the sheet reads the row's own amount, day and fund.
"use strict";
async function run(pool) {
  await pool.query(`ALTER TABLE import_file_rows ADD COLUMN IF NOT EXISTS was_cents BIGINT, ADD COLUMN IF NOT EXISTS was_day TEXT,
    ADD COLUMN IF NOT EXISTS was_fund TEXT, ADD COLUMN IF NOT EXISTS was_money BOOLEAN`);
}
module.exports = { run };
