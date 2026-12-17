// server/db/ddl/builds/2026-12-17-books1.js · BOOKS-1. THE MORNING CHECK AGAINST QUICKBOOKS.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   orgs.qbo_morning_check   the org admin's switch for the 5 AM check. On unless somebody turned it off: the check only
//                            reads QuickBooks. It still runs only where the founder's qbo_sync_enabled is on.
//   orgs.qbo_morning_lock    held while a check runs, so two never run at once (it lapses by itself after ten minutes).
//   books_checks             one check of one QuickBooks company (org + realm). Kept by company, not by connection, so a
//                            reconnect to the same company carries on and another company starts with nothing.
//   books_check_rows         the rows that check found, in one of three buckets: agree, qbo_only, steward_only. The card's
//                            three figures are sums of these rows and nothing else. A person is reached through the gift;
//                            `name` is the QuickBooks customer, kept only on a row that is in QuickBooks alone.
//                            `txns` is every QuickBooks entry behind the row, so a set is judged again whole.
//   bookkeeping_connections.signed_in_at   when somebody last signed in to this company.
async function run(pool) {
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS qbo_morning_check BOOLEAN NOT NULL DEFAULT true`);
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS qbo_morning_lock TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE bookkeeping_connections ADD COLUMN IF NOT EXISTS signed_in_at TIMESTAMPTZ`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS books_checks (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES orgs(id),
      realm_id TEXT NOT NULL,
      org_day TEXT NOT NULL,
      window_from TEXT NOT NULL,
      window_to TEXT NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      sentence TEXT,
      automatic BOOLEAN NOT NULL DEFAULT false,
      other_accounts INTEGER NOT NULL DEFAULT 0,
      skipped INTEGER NOT NULL DEFAULT 0,
      started_at TIMESTAMPTZ NOT NULL,
      finished_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by TEXT NOT NULL,
      created_by_name TEXT
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_books_checks_org ON books_checks (org_id, realm_id, started_at DESC)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS books_check_rows (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES orgs(id),
      check_id TEXT NOT NULL,
      realm_id TEXT NOT NULL,
      bucket TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'gift',
      cents BIGINT NOT NULL,
      day TEXT,
      gift_id TEXT,
      line_key TEXT,
      txn_type TEXT,
      txn_id TEXT,
      customer_id TEXT,
      name TEXT,
      reason TEXT,
      recordable BOOLEAN NOT NULL DEFAULT false,
      fund_id TEXT,
      method TEXT,
      check_number TEXT,
      memo TEXT,
      txns TEXT[] NOT NULL DEFAULT '{}'
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_books_check_rows_check ON books_check_rows (org_id, check_id, bucket)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_books_check_rows_gift ON books_check_rows (org_id, realm_id, gift_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_books_check_rows_txns ON books_check_rows USING GIN (txns)`);
}

module.exports = { run };
