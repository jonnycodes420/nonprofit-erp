// server/db/ddl/builds/2026-12-17-fix63.js · FIX-63 item 4. WHAT A MERGE TOOK OFF, SO ITS UNDO CAN PUT IT BACK.
//
// Additive only, on part7's DDL session (schema.js ddlSession): a short lock_timeout and a retry. A nullable column with
// no default rewrites no row.
//   donor_merges.gift_undo   { removed: [a gift's snapshot, giftDeleteUndo.js], parts: { name: what that product put on the merge for its Undo } }
"use strict";
async function run(pool) {
  await pool.query(`ALTER TABLE donor_merges ADD COLUMN IF NOT EXISTS gift_undo JSONB`);
}

module.exports = { run };
