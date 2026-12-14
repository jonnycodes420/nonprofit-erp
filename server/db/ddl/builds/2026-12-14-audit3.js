// server/db/ddl/builds/2026-12-14-audit3.js · AUDIT-3. A TASK STEWARD MADE HAS A LINE IN THE AUDIT.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
// A person's write is recorded by the request middleware. A task Steward opens on its own (a job,
// a webhook, a journey moving a step, the Thread's trigger mirroring a step a job opened) passes no
// request, and is written from some twenty places. So the database records it, once, where every
// one of them lands: a task inserted with a `system:` creator gets one fin_audit_log row, by that
// creator, naming the task and its person (changes.record.donor_id, which the audit's person filter
// reads). Seeded and sample rows are left out: they are fixtures, not work (`system:seed…`, `is_sample`, and a
// session the demo seed marks with `steward.seeding`).
//
// A job that closes, voids, reopens or deletes a task does it through some forty statements (most of
// them closing a Thread step, which the Thread's trigger mirrors onto the task). Inside a background
// job, server/db/query.js runs each statement that writes tasks, threads or grant deadlines with
// `steward.actor` / `steward.actor_name` set for that statement's transaction (the job, from
// server/jobs/jobTick.js). This trigger reads them: a task changed under a system actor gets its row.
// A person's write never sets them, so a person's own changes stay the middleware's one row.
// A close through server/tasks/systemTasks.js writes its own row with the reason, so it is skipped here.
// The append-only trigger on fin_audit_log allows inserts.
async function run(pool) {
  await pool.query(`
    CREATE OR REPLACE FUNCTION steward_task_system_audit() RETURNS TRIGGER AS $fn$
    DECLARE
      who TEXT := NULLIF(current_setting('steward.actor', true), '');
      who_name TEXT := NULLIF(current_setting('steward.actor_name', true), '');
      r tasks%ROWTYPE;
      act TEXT;
      line TEXT;
    BEGIN
      IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
      -- Fixtures, not work: sample rows, and a seed's own session (scripts/ci/seed-demo.js sets it).
      IF r.is_sample IS TRUE OR current_setting('steward.seeding', true) = 'on' THEN RETURN NULL; END IF;
      IF TG_OP = 'INSERT' THEN
        IF who IS NULL AND NEW.created_by LIKE 'system:%' AND NEW.created_by NOT LIKE 'system:seed%' THEN
          who := NEW.created_by; who_name := COALESCE(NEW.created_by_name, 'Steward');
        END IF;
        act := 'created';
        line := 'Opened a task' || CASE WHEN NEW.due IS NOT NULL AND NEW.due <> '' THEN ', due ' || NEW.due ELSE '' END;
      ELSIF TG_OP = 'DELETE' THEN
        act := 'deleted'; line := 'Deleted a task';
      ELSE
        -- systemTasks.closeTasks wrote this close's row, with its reason.
        IF NEW.closed_reason IS NOT NULL AND NEW.closed_reason IS DISTINCT FROM OLD.closed_reason THEN RETURN NULL; END IF;
        IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL THEN
          act := 'voided'; line := 'Took a task off the list' || COALESCE(' (' || NEW.voided_reason || ')', '');
        ELSIF OLD.done = 0 AND NEW.done = 1 THEN act := 'closed'; line := 'Closed a task';
        ELSIF OLD.done = 1 AND NEW.done = 0 THEN act := 'reopened'; line := 'Reopened a task';
        ELSIF (OLD.title, OLD.due) IS DISTINCT FROM (NEW.title, NEW.due) THEN
          act := 'updated'; line := 'Changed a task' || CASE WHEN OLD.title IS DISTINCT FROM NEW.title THEN ' (was: ' || LEFT(OLD.title, 120) || ')' ELSE '' END;
        ELSE RETURN NULL;
        END IF;
      END IF;
      IF who IS NULL OR who NOT LIKE 'system:%' OR who LIKE 'system:seed%' THEN RETURN NULL; END IF;
      INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id,
                                 entity_label, changes, summary, request_path)
      VALUES ('al_' || substr(md5(random()::text || clock_timestamp()::text || r.id || act), 1, 20),
              r.org_id, who, COALESCE(who_name, 'Steward'), 'system', act, 'task', r.id,
              CASE WHEN r.title LIKE '%@%' THEN NULL ELSE LEFT(r.title, 200) END,
              CASE WHEN r.donor_id IS NULL THEN '{}'::jsonb
                   ELSE jsonb_build_object('record', jsonb_build_object('donor_id', r.donor_id, 'type', 'task')) END,
              CASE WHEN line LIKE '%@%' THEN initcap(act) || ' a task' ELSE line END, who);
      -- The orgs this statement changed, for the job's own "ran" row (server/db/jobActor.js reads it back).
      PERFORM set_config('steward.touched', COALESCE(current_setting('steward.touched', true), '') || r.org_id || ',', true);
      RETURN NULL;
    END $fn$ LANGUAGE plpgsql`);
  await pool.query(`DROP TRIGGER IF EXISTS trg_task_system_audit ON tasks`);
  await pool.query(`CREATE TRIGGER trg_task_system_audit AFTER INSERT OR UPDATE OR DELETE ON tasks
                      FOR EACH ROW EXECUTE FUNCTION steward_task_system_audit()`);
}

module.exports = { run };
