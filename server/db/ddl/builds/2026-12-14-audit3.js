// server/db/ddl/builds/2026-12-14-audit3.js · AUDIT-3. A TASK STEWARD MADE HAS A LINE IN THE AUDIT.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
// A person's write is recorded by the request middleware. A task Steward opens on its own (a job,
// a webhook, a journey moving a step, the Thread's trigger mirroring a step a job opened) passes no
// request, and is written from some twenty places. So the database records it, once, where every
// one of them lands: a task inserted with a `system:` creator gets one fin_audit_log row, by that
// creator, naming the task and its person (changes.record.donor_id, which the audit's person filter
// reads). Seeded and sample rows are left out: they are fixtures, not work.
//
// Closing is not done here: a job closes a task through server/tasks/systemTasks.js, which writes
// its own row with the reason. The append-only trigger on fin_audit_log allows inserts.
async function run(pool) {
  await pool.query(`
    CREATE OR REPLACE FUNCTION steward_task_system_audit() RETURNS TRIGGER AS $fn$
    BEGIN
      IF NEW.created_by LIKE 'system:%' AND NEW.created_by NOT LIKE 'system:seed%'
         AND NEW.is_sample IS NOT TRUE THEN
        INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id,
                                   entity_label, changes, summary, request_path)
        VALUES ('al_' || substr(md5(random()::text || clock_timestamp()::text || NEW.id), 1, 20),
                NEW.org_id, NEW.created_by, COALESCE(NEW.created_by_name, 'Steward'), 'system', 'created', 'task', NEW.id,
                CASE WHEN NEW.title LIKE '%@%' THEN NULL ELSE LEFT(NEW.title, 200) END,
                CASE WHEN NEW.donor_id IS NULL THEN '{}'::jsonb
                     ELSE jsonb_build_object('record', jsonb_build_object('donor_id', NEW.donor_id, 'type', 'task')) END,
                'Opened a task' || CASE WHEN NEW.due IS NOT NULL AND NEW.due <> '' THEN ', due ' || NEW.due ELSE '' END,
                NEW.created_by);
      END IF;
      RETURN NEW;
    END $fn$ LANGUAGE plpgsql`);
  await pool.query(`DROP TRIGGER IF EXISTS trg_task_system_audit ON tasks`);
  await pool.query(`CREATE TRIGGER trg_task_system_audit AFTER INSERT ON tasks
                      FOR EACH ROW EXECUTE FUNCTION steward_task_system_audit()`);
}

module.exports = { run };
