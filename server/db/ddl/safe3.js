// server/db/ddl/safe3.js · SAFE-3. A GIFT GOES THROUGH OR THE PAGE SAYS WHY.
//
// Additive only. `pool` is the DDL session (schema.js ddlSession): a short
// lock_timeout and a retry.
//
//   orgs.stripe_refusal      Stripe's own words the last time it refused to open a
//                            checkout for the org's account ("In order to use
//                            Checkout, you must set an account or business name"),
//                            for the Connections card. NULL once a checkout opens.
//   orgs.stripe_refused_at   when. For a day after it, the public pages say they
//                            can't take gifts online (server/give/takesGifts.js).
//   thank_you_drafts.sent_batch_id  the Mark sent this draft was marked in, one id
//                            for "Mark all as sent", so Recent changes lists it as
//                            one line with one Undo (server/outreach/thankYouBatch.js).
// No row is written here.
async function run(pool) {
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS stripe_refusal TEXT`);
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS stripe_refused_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE thank_you_drafts ADD COLUMN IF NOT EXISTS sent_batch_id TEXT`);
  await pool.query(`ALTER TABLE thank_you_drafts ADD COLUMN IF NOT EXISTS sent_by TEXT`);
}
module.exports = { run };
