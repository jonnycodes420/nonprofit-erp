// server/db/changes/2026-12-29-fix111.js · FIX-111. A COMPANY STEWARD HAS NEVER HEARD OF CAN SEND ITS GIFTS.
//
// The connection itself is a row in giving_sources (provider 'custom-<16 hex>', so its payment ids are its own).
//   source_addresses      its private address: the hash of the token, never the token; the signing secret, sealed; the
//                         hour's count; and when it was stopped (too many messages) or closed (replaced, disconnected)
//   source_mappings       which field is which, as each person saved it. Only ever added to; the newest one is used.
//   source_messages       each message, with card and bank numbers already blanked. `body` is JSON, not JSONB: it keeps the
//                         sender's own order. Blanked 90 days after it was dealt with.
//   source_message_gifts  what became of each gift in a message (one row per entry). No name is kept: `who` is a hash.
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS source_addresses (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), source_id TEXT NOT NULL REFERENCES giving_sources(id),
      token_hash TEXT NOT NULL, hint TEXT NOT NULL, signing_sealed TEXT,
      hour_start TIMESTAMPTZ, hour_count INT NOT NULL DEFAULT 0, stopped_at TIMESTAMPTZ, closed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_by TEXT NOT NULL, created_by_name TEXT NOT NULL,
      CONSTRAINT source_addresses_sealed_only CHECK (signing_sealed IS NULL OR signing_sealed LIKE 'v1.%'))`);
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS source_addresses_token ON source_addresses (token_hash)`);
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS source_addresses_one_open ON source_addresses (source_id) WHERE closed_at IS NULL`);
  await db.query(`CREATE INDEX IF NOT EXISTS source_addresses_org ON source_addresses (org_id)`);

  await db.query(`CREATE TABLE IF NOT EXISTS source_mappings (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), source_id TEXT NOT NULL REFERENCES giving_sources(id),
      seq BIGINT GENERATED ALWAYS AS IDENTITY, mapping JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_by TEXT NOT NULL, created_by_name TEXT NOT NULL)`);
  await db.query(`CREATE INDEX IF NOT EXISTS source_mappings_newest ON source_mappings (org_id, source_id, seq DESC)`);

  await db.query(`CREATE TABLE IF NOT EXISTS source_messages (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), source_id TEXT NOT NULL REFERENCES giving_sources(id),
      seq BIGINT GENERATED ALWAYS AS IDENTITY, body JSON, body_hash TEXT NOT NULL, pasted BOOLEAN NOT NULL DEFAULT FALSE,
      state TEXT NOT NULL DEFAULT 'new', outcome TEXT, received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), settled_at TIMESTAMPTZ, blanked_at TIMESTAMPTZ,
      created_by TEXT NOT NULL, created_by_name TEXT NOT NULL,
      CONSTRAINT source_messages_state CHECK (state IN ('new','waiting','done')))`);
  await db.query(`CREATE INDEX IF NOT EXISTS source_messages_todo ON source_messages (source_id, state, seq)`);
  await db.query(`CREATE INDEX IF NOT EXISTS source_messages_same ON source_messages (source_id, body_hash, received_at)`);
  await db.query(`CREATE INDEX IF NOT EXISTS source_messages_org ON source_messages (org_id, received_at)`);
  await db.query(`CREATE INDEX IF NOT EXISTS source_messages_to_blank ON source_messages (settled_at) WHERE blanked_at IS NULL AND settled_at IS NOT NULL`);

  await db.query(`CREATE TABLE IF NOT EXISTS source_message_gifts (
      message_id TEXT NOT NULL REFERENCES source_messages(id) ON DELETE CASCADE, n INT NOT NULL, org_id TEXT NOT NULL REFERENCES orgs(id), source_id TEXT NOT NULL,
      payment_id TEXT, state TEXT NOT NULL, reason TEXT, problem TEXT, detail JSONB, answer JSONB,
      cents BIGINT, made_on DATE, who TEXT, fund_id TEXT, refund_cents BIGINT,
      created_by TEXT NOT NULL, created_by_name TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (message_id, n))`);
  await db.query(`CREATE INDEX IF NOT EXISTS source_message_gifts_payment ON source_message_gifts (source_id, payment_id)`);
  await db.query(`CREATE INDEX IF NOT EXISTS source_message_gifts_waiting ON source_message_gifts (org_id, source_id) WHERE state = 'waiting'`);
};
