// server/db/ddl/safe2.js · SAFE-2. NOTHING GOES PUBLIC OR GETS LOST BY DEFAULT.
//
// Additive only. `pool` is the DDL session (schema.js ddlSession): a short
// lock_timeout and a retry.
//
//   orgs.stripe_charges_enabled   Stripe's own answer to "can this account take a
//                                 card" (charges_enabled), the last time Steward
//                                 asked. NULL = never asked. stripe_connected is set
//                                 when the onboarding LINK is made, so it is not this.
//   orgs.stripe_charges_checked_at when that answer was given.
// No row is written here.
async function run(pool) {
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS stripe_charges_enabled BOOLEAN`);
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS stripe_charges_checked_at TIMESTAMPTZ`);
}
module.exports = { run };
