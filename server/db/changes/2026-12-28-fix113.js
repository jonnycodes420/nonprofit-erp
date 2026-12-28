// server/db/changes/2026-12-28-fix113.js · FIX-113. A PAYMENT STEWARD SAW AND COULDN'T COUNT IS WRITTEN DOWN.
//
//   source_waiting              one row per payment of a giving source that hasn't cleared, can't be read, or that the one
//                               look back over 180 days found. Closed with an outcome, never deleted (server/connections/waiting.js).
//   giving_sources.lookback_at  when that look back was done. Empty: the next check does it, once.
//   giving_sources.lookback_since  the day a look back that stopped at its page limit reads from (YYYY-MM-DD), until it is done.
//   gifts_taken_out             the payment id of a gift on somebody deleted for good, so a check that reads back that far
//                               doesn't bring them in again. An id and cents, nothing about the person (takenOut.js).
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS source_waiting (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    source_id TEXT NOT NULL REFERENCES giving_sources(id) ON DELETE CASCADE,
    external_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    made_on DATE,
    look_from DATE NOT NULL,
    amount_cents BIGINT,
    donor_name TEXT,
    method TEXT,
    location_id TEXT,
    newest BOOLEAN NOT NULL DEFAULT FALSE,
    state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','found','closed')),
    outcome TEXT,
    first_seen DATE NOT NULL,
    last_seen DATE NOT NULL,
    closed_on DATE,
    created_by TEXT NOT NULL,
    created_by_name TEXT,
    UNIQUE (source_id, external_id))`);
  await db.query(`CREATE INDEX IF NOT EXISTS source_waiting_org ON source_waiting (org_id, source_id, state)`);
  await db.query(`ALTER TABLE giving_sources ADD COLUMN IF NOT EXISTS lookback_at TIMESTAMPTZ`);
  await db.query(`ALTER TABLE giving_sources ADD COLUMN IF NOT EXISTS lookback_since TEXT`);
  await db.query(`CREATE TABLE IF NOT EXISTS gifts_taken_out (
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    payment_key TEXT NOT NULL,
    cents BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by TEXT NOT NULL,
    created_by_name TEXT,
    PRIMARY KEY (org_id, payment_key, cents))`);
};
