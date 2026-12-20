// server/db/ddl/builds/2026-12-20-qbo2.js · QBO-2. EVERY KIND OF MONEY REACHES QUICKBOOKS ONCE, AND SO DOES WHAT TAKES IT BACK.
//
//   gift_bookkeeping_syncs   what was sent for a gift, line by line, so a refund can mirror it after the gift itself is gone;
//                            which refunds were already taken off it when it went; and who said a voided one is dealt with
//   bookkeeping_entries      the other things Steward sends: a refund, and a register sale. One row per source per company,
//                            claimed before the call and kept, exactly as a gift's row is (FIX-20's key)
//   gift_refund_facts        a refund or a lost dispute Stripe reported, which takes money off the gift row or deletes it and
//                            leaves no row of its own. Won back, it is marked reversed, never deleted
//   processor_payouts        a payout as Stripe states it: what reached the bank, and the lines behind it
// The two Stripe's own events write go with their org: nobody reads them without it.
// Additive only; no row is written here.
"use strict";
async function run(pool) {
  for (const col of ["sent_lines JSONB", "netted_refunds JSONB", "gift_cents INTEGER", "fee_cents INTEGER", "deposit_account_id TEXT", "bank_cents INTEGER", "void_done_at TIMESTAMPTZ", "void_done_by TEXT", "void_done_by_name TEXT"])
    await pool.query(`ALTER TABLE gift_bookkeeping_syncs ADD COLUMN IF NOT EXISTS ${col}`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bookkeeping_entries (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES orgs(id),
      vendor TEXT NOT NULL DEFAULT 'quickbooks',
      realm_id TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL CHECK (kind IN ('refund','sale')),
      source_key TEXT NOT NULL,
      gift_id TEXT,
      status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending','synced','skipped','failed')),
      txn_type TEXT,
      qbo_id TEXT,
      request_id TEXT,
      customer_id TEXT,
      amount_cents INTEGER NOT NULL,
      sent_lines JSONB,
      error TEXT,
      error_code TEXT,
      attempts INTEGER NOT NULL DEFAULT 1,
      synced_at TIMESTAMPTZ,
      void_done_at TIMESTAMPTZ, void_done_by TEXT, void_done_by_name TEXT,
      created_by TEXT NOT NULL, created_by_name TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS bookkeeping_entries_once ON bookkeeping_entries (org_id, vendor, realm_id, kind, source_key)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS bookkeeping_entries_gift ON bookkeeping_entries (org_id, gift_id)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gift_refund_facts (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
      gift_id TEXT NOT NULL,
      stripe_payment_id TEXT,
      cents INTEGER NOT NULL CHECK (cents > 0),
      refunded_on TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('stripe_refund','stripe_dispute')),
      reversed_at TIMESTAMPTZ,
      created_by TEXT NOT NULL, created_by_name TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS gift_refund_facts_gift ON gift_refund_facts (org_id, gift_id)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS processor_payouts (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
      provider TEXT NOT NULL DEFAULT 'stripe',
      payout_ref TEXT NOT NULL,
      amount_cents BIGINT NOT NULL,
      arrived_on TEXT NOT NULL,
      lines JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_by TEXT NOT NULL, created_by_name TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS processor_payouts_once ON processor_payouts (org_id, provider, payout_ref)`);
}

module.exports = { run };
