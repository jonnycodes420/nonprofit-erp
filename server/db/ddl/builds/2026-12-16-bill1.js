// server/db/ddl/builds/2026-12-16-bill1.js · BILL-1.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   close_links   the terms a close link was sent with (price, interval, setup fee, first charge day), so a fresh
//                 link can never fall back on today's band price; the Steward page the link opens (page_token: the
//                 same bearer link checkout_url already holds); when it stops working; and what replaced it.
//   orgs          what Stripe said about a failed charge and a planned cancel, so Billing can say what happens next.
//   platform_payments   the receipt, claimed once and sent once.
//   hubspot_follow      one row per close made in Steward: the HubSpot deal it moved, or why none moved.
async function run(pool) {
  for (const c of ["page_token TEXT", "expires_at TIMESTAMPTZ", "price_cents INTEGER", "billing_every TEXT", "stripe_price_id TEXT",
    "setup_cents INTEGER", "setup_price_id TEXT", "first_charge_on DATE", "session_at TIMESTAMPTZ", "replaced_by TEXT"]) {
    await pool.query(`ALTER TABLE close_links ADD COLUMN IF NOT EXISTS ${c}`);
  }
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_close_links_page_token ON close_links (page_token) WHERE page_token IS NOT NULL`);
  for (const c of ["billing_failed_cents INTEGER", "billing_failed_at TIMESTAMPTZ", "billing_next_attempt_at TIMESTAMPTZ", "billing_cancel_at TIMESTAMPTZ"]) {
    await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS ${c}`);
  }
  for (const c of ["receipt_claimed_at TIMESTAMPTZ", "receipt_sent_at TIMESTAMPTZ"]) {
    await pool.query(`ALTER TABLE platform_payments ADD COLUMN IF NOT EXISTS ${c}`);
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS hubspot_follow (
      link_id TEXT NOT NULL,
      outcome TEXT NOT NULL,
      deal_id TEXT,
      result TEXT NOT NULL,
      sentence TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      PRIMARY KEY (link_id, outcome)
    )`);
}

module.exports = { run };
