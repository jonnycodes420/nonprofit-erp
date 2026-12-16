// server/db/ddl/builds/2026-12-16-honest16.js · HONEST-16 item 1. A GIFT SAVED THROUGH "SAVE ANYWAY?", AND THE ORG'S OWN LINE FOR ASKING.
//
// Additive only. `pool` is part7's DDL session (schema.js ddlSession): a short lock_timeout and a retry, so an ALTER
// never queues in front of reads. Nullable columns with no default rewrite no row.
//
//   gifts.amount_asked_at            the moment somebody answered "Save anyway" for this gift's amount; null for every other gift
//   gifts.amount_confirmed_at/by     who said the amount is right, on the profile
//   orgs.gift_ask_over_cents         the amount above which a typed gift asks first; null = Steward's own line (giftOutlier.js)
"use strict";
async function run(pool) {
  await pool.query(`ALTER TABLE gifts ADD COLUMN IF NOT EXISTS amount_asked_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE gifts ADD COLUMN IF NOT EXISTS amount_confirmed_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE gifts ADD COLUMN IF NOT EXISTS amount_confirmed_by TEXT`);
  await pool.query(`ALTER TABLE gifts ADD COLUMN IF NOT EXISTS amount_confirmed_by_name TEXT`);
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS gift_ask_over_cents BIGINT`);
}

module.exports = { run };
