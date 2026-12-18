// server/db/ddl/builds/2026-12-17-fix65.js · FIX-65 item 1. A REDACTED COPY OF AN AUDIT ROW THAT NAMED SOMEONE ERASED.
//
// Additive only, on part7's DDL session (a short lock_timeout and a retry). No row is written here.
// fin_audit_log is append-only (a trigger refuses UPDATE and DELETE), so a task title written into it, "Send personal
// thank-you to <name>", could never be taken out. The erasure (server/erasure/eraseWords.js) writes the row's redacted
// words here instead, and every reader of the log reads the row through its copy. One copy per audit row.
"use strict";
async function run(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS fin_audit_redactions (
      audit_id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      entity_label TEXT,
      summary TEXT,
      changes JSONB,
      before_fields JSONB,
      after_fields JSONB,
      redacted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_fin_audit_redactions_org ON fin_audit_redactions(org_id)`);
}

module.exports = { run };
