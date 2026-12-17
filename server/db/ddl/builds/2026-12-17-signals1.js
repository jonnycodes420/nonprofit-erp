// server/db/ddl/builds/2026-12-17-signals1.js · SIGNALS-1. WHAT A PRODUCT NOTICED ABOUT A PERSON.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
// person_signals: one row for each thing a product noticed (server/core/signals.js is its one writer and reader).
//   person_id   who it is about; NULL only on person.erased, which names no one
//   kind        one of docs/architecture/products.json "signals" (server/core/signalKinds.js)
//   facts       amounts in cents, dates and ids, and nothing a donor typed
//   source_id   the product's own row
//   idem_key    the same thing told twice (a retried webhook, a form sent again) is one signal
//   import_id   the file it came from, so that import's Undo takes it back
async function run(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS person_signals (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      person_id TEXT,
      kind TEXT NOT NULL,
      facts JSONB NOT NULL DEFAULT '{}'::jsonb,
      occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      source_id TEXT,
      idem_key TEXT NOT NULL,
      import_id TEXT,
      created_by TEXT NOT NULL,
      created_by_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_person_signals_key ON person_signals(org_id, idem_key)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_person_signals_person ON person_signals(org_id, person_id, occurred_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_person_signals_kind ON person_signals(org_id, kind, occurred_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_person_signals_import ON person_signals(org_id, import_id) WHERE import_id IS NOT NULL`);
}
module.exports = { run };
