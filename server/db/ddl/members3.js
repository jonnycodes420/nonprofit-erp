// server/db/ddl/members3.js · MEMBERS-3. ONE LEVEL CAN BE THE HIGHLIGHTED ONE.
//
// Additive only. `pool` is the DDL session (schema.js ddlSession): a short lock_timeout and a retry.
//
//   membership_levels.highlighted   the one level an admin marks to stand out on the membership page
//                                   (PUT /membership-levels/:id/highlight turns the others off in the
//                                   same transaction). Default false, so no level changes on deploy.
// No row is written here.
"use strict";
async function run(pool) {
  await pool.query(`ALTER TABLE membership_levels ADD COLUMN IF NOT EXISTS highlighted BOOLEAN NOT NULL DEFAULT false`);
}
module.exports = { run };
