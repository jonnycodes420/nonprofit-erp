// server/db/ddl/builds/2026-11-29-pricing2.js · PRICING-2. PER-ORG PRICE TERMS, SET ON /ops.
//
// Additive only, on part7's DDL session (a short lock_timeout and a retry). No row is written.
//
//   org_price_terms  one row per term Jonathan sets for an org on /ops: a negotiated rate
//                    (monthly_cents, annual_cents), setup waived, free until a date (until_on),
//                    or a quote for an org over 10,000 records (its price, and the Stripe price
//                    created for it). Every row carries a reason and the actor stamp. A term
//                    ends (ended_at, ended_by) rather than being deleted, so the history stays.
//                    Written only by server/admin/priceTerms.js.
async function run(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS org_price_terms (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('rate', 'setup_waived', 'free_until', 'quote')),
    monthly_cents INTEGER,
    annual_cents INTEGER,
    until_on DATE,
    reason TEXT NOT NULL,
    stripe_price_monthly TEXT,
    stripe_price_annual TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    ended_at TIMESTAMPTZ,
    ended_by TEXT,
    ended_by_name TEXT
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_org_price_terms_open ON org_price_terms (org_id) WHERE ended_at IS NULL`);
}

module.exports = { run };
