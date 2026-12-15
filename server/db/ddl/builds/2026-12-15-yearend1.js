// server/db/ddl/builds/2026-12-15-yearend1.js · YEAREND-1. A YEAR-END RUN IS A RECORD, AND MAKING ONE SENDS NOTHING.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   statement_runs       one row per run: the tax year, who was chosen, where it is up to, and what it found (counts and
//                        the reconciliation, in cents). It holds no donor's name: a person left out is an id and a reason.
//   statement_run_items  the statement each donor or household has in that run, and whether it is new, changed or the
//                        same paper as the run before. A run picked up again after a restart skips what it already has.
//   receipts.mailed_at   the day somebody said the printed statement was mailed. A statement has gone to its donor when
//                        sent_at or mailed_at is set, and only then does the donor's own page list it.
//   receipts.send_claim  the send plan a statement's email was claimed under, so no retry can email one twice.
//   receipts.replaces_id the statement this one replaced.
async function run(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS statement_runs (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    tax_year INTEGER NOT NULL,
    filter JSONB,
    include_hours BOOLEAN NOT NULL DEFAULT false,
    status TEXT NOT NULL DEFAULT 'waiting',
    total INTEGER NOT NULL DEFAULT 0,
    done INTEGER NOT NULL DEFAULT 0,
    failed JSONB NOT NULL DEFAULT '[]'::jsonb,
    result JSONB,
    error TEXT,
    send_state JSONB,
    created_by TEXT,
    created_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS statement_runs_org_year ON statement_runs (org_id, tax_year, created_at DESC)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS statement_run_items (
    run_id TEXT NOT NULL,
    org_id TEXT NOT NULL,
    entry_key TEXT NOT NULL,
    receipt_id TEXT NOT NULL,
    change TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (run_id, entry_key)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS statement_run_items_org ON statement_run_items (org_id)`);
  await pool.query(`ALTER TABLE receipts ADD COLUMN IF NOT EXISTS mailed_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE receipts ADD COLUMN IF NOT EXISTS mailed_by_name TEXT`);
  await pool.query(`ALTER TABLE receipts ADD COLUMN IF NOT EXISTS send_claim TEXT`);
  await pool.query(`ALTER TABLE receipts ADD COLUMN IF NOT EXISTS replaces_id TEXT`);
}

module.exports = { run };
