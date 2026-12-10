// server/db/ddl/close1.js · CLOSE-1. A HUBSPOT DEAL'S CLOSE LINK.
//
// Additive only. `pool` is the DDL session (schema.js ddlSession): a short
// lock_timeout and a retry, so an ALTER never queues in front of reads.
//
// A close link the HubSpot deal sync minted names its deal. The unique index is
// the rule "a deal mints at most one link": two syncs racing on one deal both
// reach Stripe, and the second INSERT is refused here, so only one link exists.
async function run(pool) {
  await pool.query(`ALTER TABLE close_links ADD COLUMN IF NOT EXISTS hubspot_deal_id TEXT`);
  await pool.query(`ALTER TABLE close_links ADD COLUMN IF NOT EXISTS hubspot_deal_name TEXT`);
  await pool.query(`ALTER TABLE close_links ADD COLUMN IF NOT EXISTS hubspot_owner_name TEXT`);
  await pool.query(`ALTER TABLE close_links ADD COLUMN IF NOT EXISTS hubspot_pipeline_id TEXT`);
  // What Stripe said happened, and when HubSpot was told: 'won' or 'expired'.
  // `hubspot_told_at` is the claim that makes a redelivered webhook a no-op.
  await pool.query(`ALTER TABLE close_links ADD COLUMN IF NOT EXISTS checkout_paid_usd NUMERIC(12,2)`);
  await pool.query(`ALTER TABLE close_links ADD COLUMN IF NOT EXISTS checkout_completed_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE close_links ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE close_links ADD COLUMN IF NOT EXISTS hubspot_outcome TEXT`);
  await pool.query(`ALTER TABLE close_links ADD COLUMN IF NOT EXISTS hubspot_told_at TIMESTAMPTZ`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS close_links_one_per_hubspot_deal
                    ON close_links (hubspot_deal_id) WHERE hubspot_deal_id IS NOT NULL`);
  // One note per problem per deal. The sync reads the stage every few minutes;
  // a deal missing its plan is told so once, not every three minutes. A new
  // problem (a different property missing) is a new mark and a new note.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS hubspot_deal_notes (
      deal_id TEXT NOT NULL,
      mark TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      PRIMARY KEY (deal_id, mark)
    )`);
}

module.exports = { run };
