// server/db/ddl/builds/2026-12-19-hotfix-fee.js · HOTFIX-FEE. HOW THE COVER-THE-FEE BOX STARTS.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   orgs.cover_fees_start_checked    whether the box that lets a donor cover the card fee starts ticked.
//                                    Off for every org unless an admin turns it on (Settings › Giving pages).
//                                    orgs.cover_fees_enabled still decides whether the box shows at all.
async function run(pool) {
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS cover_fees_start_checked BOOLEAN NOT NULL DEFAULT false`);
}
module.exports = { run };
