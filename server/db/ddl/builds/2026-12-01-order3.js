// server/db/ddl/builds/2026-12-01-order3.js · ORDER-3. A SIGNER ALWAYS REACHES THE CARD STEP.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry).
//
//   start_links.card_step_failed_at / card_step_error   item 4: she signed and the card step
//       failed; /ops → Onboarding → Stuck lists the order with the reason until the card step works.
//   staging_walk_orders   item 6: the staging walk's order leg, one row per run: the walk org's
//       billing columns as they were before the run (`snapshot`), and the Stripe test customer and
//       subscription the run made, so the cleanup puts the org back exactly. Written on staging only.
// No row is written here.
async function run(pool) {
  await pool.query(`ALTER TABLE start_links ADD COLUMN IF NOT EXISTS card_step_failed_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE start_links ADD COLUMN IF NOT EXISTS card_step_error TEXT`);
  await pool.query(`CREATE TABLE IF NOT EXISTS staging_walk_orders (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id),
    start_link_id TEXT,
    deal_id TEXT,
    order_number TEXT,
    snapshot JSONB NOT NULL,
    customer_id TEXT,
    subscription_id TEXT,
    cleaned_at TIMESTAMPTZ,
    cleanup JSONB,
    created_by TEXT NOT NULL,
    created_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_staging_walk_orders_org ON staging_walk_orders (org_id, created_at DESC)`);
}

module.exports = { run };
