// server/db/ddl/safe4.js · SAFE-4. NO ONE-WAY DOORS.
//
// Additive only. `pool` is the DDL session (schema.js ddlSession): a short
// lock_timeout and a retry.
//
//   thank_you_drafts.skipped_by       who skipped the draft (Skip, or Not sending this), so
//   thank_you_drafts.skipped_by_name  Recent changes lists it for them with Undo
//                                     (server/outreach/skippedThanks.js). Older skips have none,
//                                     and still show on Acknowledgments' Skipped list.
//   memberships.ends_at_term          Cancel membership "at the end of its term": it stays
//                                     current to its expiry, never renews, and the sweep
//                                     cancels it the day after (server/memberships/cancel.js).
//   memberships.cancelled_from        the status a cancel took it from (active or grace), so
//                                     Undo puts that back.
// No row is written here.
async function run(pool) {
  await pool.query(`ALTER TABLE thank_you_drafts ADD COLUMN IF NOT EXISTS skipped_by TEXT`);
  await pool.query(`ALTER TABLE thank_you_drafts ADD COLUMN IF NOT EXISTS skipped_by_name TEXT`);
  await pool.query(`ALTER TABLE memberships ADD COLUMN IF NOT EXISTS ends_at_term BOOLEAN`);
  await pool.query(`ALTER TABLE memberships ADD COLUMN IF NOT EXISTS cancelled_from TEXT`);
}
module.exports = { run };
