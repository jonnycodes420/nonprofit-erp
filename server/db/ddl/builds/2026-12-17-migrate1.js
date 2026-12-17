// server/db/ddl/builds/2026-12-17-migrate1.js · MIGRATE-1. THE SIGNED VERIFICATION SHEET.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   import_file_rows      every money row of an imported file, as the file said it, written in the import's own
//                         transaction: what it became (gift_id) or why it did not (reason). The sheet is worked out
//                         from these, so "from your export file" is the file's own rows and never Steward's gifts.
//   migrations            one move from one old system; migration_runs says which imports are in it (an import is in one).
//   migration_reports     the old system's own summary reports set beside it, and what each one counts.
//   migration_signers     the people the director named, who may sign as well as an admin.
//   migration_signatures  each signing: the sheet as it read, its PDF, and each gift's state, so a later edit is seen.
//                         A signed row is never changed: an UPDATE is refused by the trigger below.
async function run(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS import_file_rows (
      org_id TEXT NOT NULL, import_id TEXT NOT NULL, n INTEGER NOT NULL,
      sheet TEXT, line INTEGER,
      kind TEXT NOT NULL, reason TEXT, words TEXT,
      gift_id TEXT,
      donor_id TEXT,
      who TEXT, old_key TEXT, old_id TEXT,
      date TEXT, cents BIGINT NOT NULL, fund TEXT, campaign TEXT,
      PRIMARY KEY (import_id, n)
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_import_file_rows_org ON import_file_rows (org_id, donor_id)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS migrations (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, system TEXT NOT NULL, name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_by TEXT NOT NULL, created_by_name TEXT NOT NULL,
      updated_at TIMESTAMPTZ, updated_by TEXT, updated_by_name TEXT
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_migrations_org ON migrations (org_id)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS migration_runs (
      org_id TEXT NOT NULL, migration_id TEXT NOT NULL, import_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_by TEXT NOT NULL, created_by_name TEXT NOT NULL,
      PRIMARY KEY (org_id, import_id)
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS migration_reports (
      org_id TEXT NOT NULL, migration_id TEXT NOT NULL, sheet_id TEXT NOT NULL, counts JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_by TEXT NOT NULL, created_by_name TEXT NOT NULL,
      PRIMARY KEY (migration_id, sheet_id)
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS migration_signers (
      org_id TEXT NOT NULL, migration_id TEXT NOT NULL, user_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_by TEXT NOT NULL, created_by_name TEXT NOT NULL,
      PRIMARY KEY (migration_id, user_id)
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS migration_signatures (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, migration_id TEXT NOT NULL,
      signer_name TEXT NOT NULL, signer_title TEXT NOT NULL, signed_at TIMESTAMPTZ NOT NULL,
      sheet JSONB NOT NULL, state_key TEXT NOT NULL, gift_state TEXT NOT NULL,
      pdf BYTEA NOT NULL, pdf_sha256 TEXT NOT NULL, build_sha TEXT NOT NULL,
      created_by TEXT NOT NULL, created_by_name TEXT NOT NULL
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_migration_signatures ON migration_signatures (migration_id, signed_at DESC)`);
  await pool.query(`
    CREATE OR REPLACE FUNCTION migration_signature_kept() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'a signed verification sheet is never changed'; END $$ LANGUAGE plpgsql`);
  const { rows } = await pool.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'trg_migration_signature_kept'`);
  if (!rows.length) await pool.query(`CREATE TRIGGER trg_migration_signature_kept BEFORE UPDATE ON migration_signatures FOR EACH ROW EXECUTE FUNCTION migration_signature_kept()`);
}

module.exports = { run };
