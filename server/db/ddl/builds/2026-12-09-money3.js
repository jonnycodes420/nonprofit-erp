// server/db/ddl/builds/2026-12-09-money3.js · MONEY-3.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
// Item 1 · a declined gift is recorded. The attempt is the gift_starts row the form wrote before Stripe was asked
//   (or one written from the Stripe event when the form's row is missing). These columns say the card was declined,
//   why, how many times, who it was (the person found or created), the failed plan made for a monthly gift, and the
//   follow-up task. gift_starts is never read by a total, so the attempt never counts as money.
async function run(pool) {
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS declined_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS decline_reason TEXT`);
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS decline_count INTEGER NOT NULL DEFAULT 0`);
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS decline_event_id TEXT`);
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS payment_intent_id TEXT`);
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS donor_id TEXT`);
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS declined_plan_id TEXT`);
  await pool.query(`ALTER TABLE gift_starts ADD COLUMN IF NOT EXISTS gave_after_decline_at TIMESTAMPTZ`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_gift_starts_pi ON gift_starts (org_id, payment_intent_id) WHERE payment_intent_id IS NOT NULL`);
}

module.exports = { run };
