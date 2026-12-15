// server/db/ddl/builds/2026-12-15-erase2.js · ERASE-2. NO WORK OPENS FOR SOMEONE ERASED.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
// erasePerson (server/donors/personData.js) deletes every task, Thread step, draft and journey about the person, and
// middleware/erasedGuard.js refuses a person's write that names them. Staging still held two open steps, two tasks and
// two thank-you drafts about erased people: the work a gift starts (the after-change step, a sweep, a journey) runs on
// its own, a moment after the gift, and some of it landed after the erasure. It comes from some twenty places, so the
// rule is kept where every one of them lands: a step, task, draft or journey inserted for an erased person is stored
// closed, by `system:erase-2`, with the reason, and a name in its title taken out. The caller gets its row back as
// always. Rows from before this build: scripts/ops/erase2-open-work.js (dry run by default; Jonathan runs it).
//
// idx_donors_erased: the erased people of one org, which every people count now leaves out (giftPerson.WITHOUT_ERASED).
// ERASE-2b: FOR KEY SHARE, because work can land WHILE the erasure is being saved (66 ms, on staging): a plain read sees
// the person as they were and keeps the row open, name and all. It is the lock a foreign key to donors takes anyway. It
// waits only for a FOR UPDATE on that person (an erasure, a merge, a totals recompute), then reads the saved row. An
// insert that got there first holds it, so erasePerson's own FOR UPDATE waits for it and its DELETEs then see the row.
const REASON = "Closed by Steward: this person was erased.";
const TITLE = "Work for someone since erased";

async function run(pool) {
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_donors_erased ON donors(org_id, id) WHERE erased_at IS NOT NULL`);
  await pool.query(`
    CREATE OR REPLACE FUNCTION steward_erased_stays_closed() RETURNS TRIGGER AS $fn$
    DECLARE gone timestamptz;
    BEGIN
      IF NEW.donor_id IS NOT NULL THEN
        SELECT d.erased_at INTO gone FROM donors d WHERE d.id = NEW.donor_id FOR KEY SHARE;
      END IF;
      IF gone IS NULL THEN
        RETURN NEW;
      END IF;
      IF TG_TABLE_NAME = 'threads' THEN
        NEW.next_step_label := '${TITLE}'; NEW.draft_note := NULL; NEW.followon_type := NULL; NEW.followon_label := NULL; NEW.followon_due := NULL;
        NEW.closed_at := COALESCE(NEW.closed_at, NOW()); NEW.close_kind := COALESCE(NEW.close_kind, 'dismissed'); NEW.close_reason := '${REASON}';
      ELSIF TG_TABLE_NAME = 'tasks' THEN
        NEW.title := '${TITLE}'; NEW.notes := NULL; NEW.done := 1; NEW.completed_at := COALESCE(NEW.completed_at, NOW());
        NEW.completed_by_name := 'Steward'; NEW.closed_reason := '${REASON}';
      ELSIF TG_TABLE_NAME = 'thank_you_drafts' THEN
        NEW.body := ''; NEW.skipped_at := COALESCE(NEW.skipped_at, NOW()); NEW.skipped_by := 'system:erase-2'; NEW.skipped_by_name := 'Steward'; NEW.retired_reason := 'erased';
      ELSIF TG_TABLE_NAME = 'milestone_drafts' THEN
        NEW.body := ''; NEW.subject := ''; NEW.status := 'archived'; NEW.archived_at := COALESCE(NEW.archived_at, NOW()); NEW.archived_by := 'system:erase-2'; NEW.archived_by_name := 'Steward';
      ELSIF TG_TABLE_NAME = 'cultivation_plans' THEN
        NEW.status := 'abandoned'; NEW.closed_at := COALESCE(NEW.closed_at, NOW()); NEW.end_reason := '${REASON}';
      END IF;
      RETURN NEW;
    END $fn$ LANGUAGE plpgsql`);
  for (const t of ["threads", "tasks", "thank_you_drafts", "milestone_drafts", "cultivation_plans"]) {
    await pool.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_erased_stays_closed' AND tgrelid = '${t}'::regclass) THEN
        CREATE TRIGGER trg_erased_stays_closed BEFORE INSERT ON ${t} FOR EACH ROW EXECUTE FUNCTION steward_erased_stays_closed();
      END IF;
    END $$`);
  }
}

module.exports = { run, REASON, TITLE };
