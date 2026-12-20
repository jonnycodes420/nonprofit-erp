// server/db/ddl/builds/2026-12-20-fix73.js · FIX-73 item 1. TWO INDEXES FOR "ONE GIFT, ONE THANK-YOU".
//
// A waiting thank-you draft looks for another record of the same name in the org, and that record's drafts
// (shared/numbers/sameThanks.js HELD). Without these it read the org's people and drafts once for each draft: 36 seconds
// at 60,000 gifts and 2,000 drafts, on a number Home shows. Additive only; no row is written here.
async function run(pool) {
  // the same expression LOOKALIKE compares, or the planner can't use it
  await pool.query(`CREATE INDEX IF NOT EXISTS donors_org_same_name ON donors (org_id, LOWER(TRIM(COALESCE(name, '')))) WHERE deleted_at IS NULL AND erased_at IS NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ty_org_donor ON thank_you_drafts (org_id, donor_id)`);
}

module.exports = { run };
