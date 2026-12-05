// server/db/ddl/order4.js · ORDER-4. A NEW CUSTOMER CAN SIGN AN ORDER BEFORE SHE HAS A STEWARD ACCOUNT.
//
// Additive only, on the init session (lock_timeout and retry, schema.js ddlSession). No row is written.
// It runs right after order2 (schema.js), once start_links and the sales tables exist.
//
//   sales_made_orgs           one row per "Make their Steward org" pressed on a deal: the Steward org it made,
//                             the deal's organization it was linked to, who pressed it and, if it was undone,
//                             who undid it. The partial unique index is the one-org-per-organization rule: two
//                             presses (two tabs, a double click) make one org between them.
//   start_links.signin_key_hash   ORDER-4 item 3: the order's Checkout lands her signed in. Only the SHA-256 of the
//   start_links.signin_key_at     one-time key is kept, with when it was made (it lives 24 hours) and when it was
//   start_links.signin_used_at    spent. Null on every order made for an org that already had its admin.
//   staging_walk_orders.made_org_id   item 4: the staging walk's run that made its own org from a deal (the
//                             no-org path); its cleanup archives that org. Null on every ORDER-3 run.
async function run(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS sales_made_orgs (
    id TEXT PRIMARY KEY,
    steward_org_id TEXT NOT NULL,
    sales_org_id TEXT NOT NULL,
    deal_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    undone_at TIMESTAMPTZ,
    undone_by TEXT,
    undone_by_name TEXT
  )`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_made_orgs_live ON sales_made_orgs (sales_org_id) WHERE undone_at IS NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_sales_made_orgs_org ON sales_made_orgs (steward_org_id)`);
  await pool.query(`ALTER TABLE start_links ADD COLUMN IF NOT EXISTS signin_key_hash TEXT`);
  await pool.query(`ALTER TABLE start_links ADD COLUMN IF NOT EXISTS signin_key_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE start_links ADD COLUMN IF NOT EXISTS signin_used_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE staging_walk_orders ADD COLUMN IF NOT EXISTS made_org_id TEXT`);
}

module.exports = { run };
