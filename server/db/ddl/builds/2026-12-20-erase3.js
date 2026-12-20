// server/db/ddl/builds/2026-12-20-erase3.js · ERASE-3. ONE PERMANENT RECORD PER ERASURE, WITH NOTHING THAT IDENTIFIES THE PERSON.
//
// Additive only. `pool` is part7's DDL session. No row is written here: erasures from before this build get their
// record from scripts/ops/erase3-backfill.js (dry run by default; Jonathan runs it).
//
// erasure_records is written by server/erasure/records.js inside erasePerson's own transaction. It holds numbers, days,
// the staff member who erased and their role, and who asked as one of a fixed list (the CHECK), so no typed words about
// the person can reach it. Like fin_audit_log (part6.js) it is append-only to the application: on a connection the app
// opened (steward.app_connection) the trigger refuses UPDATE and DELETE. It has no foreign key to orgs or donors, so the
// record outlives the org row and the person row, as the audit log does.
// person_id is the erased record's id (the one the anonymous gifts still point at), never a name; it lets the backfill
// write exactly one record per erasure. An erased person is never merged.
const ASKED = require("../../../erasure/records").ASKED_KEYS;   // the one list, server/erasure/records.js

async function run(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS erasure_records (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      person_id TEXT NOT NULL,
      number TEXT NOT NULL,
      year INTEGER NOT NULL,
      seq INTEGER NOT NULL,
      erased_at TIMESTAMPTZ NOT NULL,
      erased_on TEXT NOT NULL,
      erased_by TEXT NOT NULL,
      erased_by_name TEXT NOT NULL,
      erased_by_role TEXT,
      asked_by TEXT NOT NULL CHECK (asked_by IN (${ASKED.map(a => `'${a}'`).join(", ")})),
      gifts_kept INTEGER NOT NULL DEFAULT 0,
      gifts_kept_cents BIGINT NOT NULL DEFAULT 0,
      notes_removed INTEGER, activity_removed INTEGER, tasks_removed INTEGER, drafts_removed INTEGER,
      files_removed INTEGER, tags_removed INTEGER, mailings_left INTEGER, journeys_left INTEGER,
      after_the_fact BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by TEXT NOT NULL,
      created_by_name TEXT
    )`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_erasure_records_number ON erasure_records(org_id, year, seq)`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_erasure_records_person ON erasure_records(org_id, person_id)`);
  await pool.query(`
    CREATE OR REPLACE FUNCTION steward_erasure_records_append_only() RETURNS TRIGGER AS $fn$
    BEGIN
      IF current_setting('steward.app_connection', true) IS DISTINCT FROM 'on' THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
      END IF;
      RAISE EXCEPTION 'erasure_records is append-only: % from the application is refused', TG_OP
        USING ERRCODE = 'check_violation';
    END;
    $fn$ LANGUAGE plpgsql`);
  await pool.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_erasure_records_append_only' AND tgrelid = 'erasure_records'::regclass) THEN
        CREATE TRIGGER trg_erasure_records_append_only BEFORE UPDATE OR DELETE ON erasure_records
          FOR EACH ROW EXECUTE FUNCTION steward_erasure_records_append_only();
      END IF;
    END $$`);
}

module.exports = { run, ASKED };
