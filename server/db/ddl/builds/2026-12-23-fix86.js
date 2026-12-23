// server/db/ddl/builds/2026-12-23-fix86.js · FIX-86 items 3 and 4.
//
// Additive only, on part7's DDL session. No row is written here.
//
// bookkeeping_connections.company_name: the QuickBooks company's own name (server/qbo/companyName.js).
// stripe_unrecorded: a charge on an organization's own Stripe account that is no gift in Steward, found by the hourly
//   check (server/boot/helpers-6.js), kept until somebody records it or says it isn't a gift
//   (server/finance/unrecordedCharges.js). One row a payment. The payer's name and email are cleared when it is answered.
"use strict";
async function run(pool) {
  await pool.query(`ALTER TABLE bookkeeping_connections ADD COLUMN IF NOT EXISTS company_name TEXT`);
  await pool.query(`CREATE TABLE IF NOT EXISTS stripe_unrecorded (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), payment_intent TEXT NOT NULL, charge_id TEXT,
    cents BIGINT NOT NULL, charged_on TEXT NOT NULL, payer_name TEXT, payer_email TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','recorded','not_a_gift','refunded')),
    gift_id TEXT, answered_at TIMESTAMPTZ, answered_by TEXT, answered_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_by TEXT NOT NULL, created_by_name TEXT NOT NULL,
    UNIQUE (org_id, payment_intent))`);
}
module.exports = { run };
