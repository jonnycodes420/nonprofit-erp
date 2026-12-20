// server/db/ddl/builds/2026-12-19-fix71.js · FIX-71. WHAT BIG UNDOS, THE TRASH AND HISTORY NEED OF THE DATABASE.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   imports.undo_carry   what an undo picks up from if it stops (the people and pledges to work out again, and what each
//                        person held from the file). It lived in undo_state, so 100,000 ids were written again with every
//                        batch's progress and read again by every look at the progress.
//   sheet_import_jobs.rows   how many rows the file has, so a big job is known before it has written any.
//   idx_deleted_records_record   the trash row of one record. The Trash list looked through the org's whole trash for each
//                        person on the page: 2,300 people on staging, and a page of 200 ran out of time.
//   person_changes   what changed on a person, from what to what, so History can say it. The audit log can't: it is kept
//                    seven years and can't be edited, so it holds "[person]" for a name, an email, a phone or an address
//                    (FIX-12). These rows can be erased, and an erasure erases them (server/donors/personData.js); a
//                    person's permanent deletion takes them too (ON DELETE CASCADE). Written by a trigger, so no door is
//                    missed. What Steward works out (totals, scores, the map point) is not a change somebody made.
const COLS = ["name", "middle_name", "suffix", "salutation", "spouse_name", "contact_name", "email", "email2", "phone", "mobile", "address", "address2", "city", "state", "zip", "country", "employer", "about_them", "notes", "tags", "stage", "status", "donor_type", "person_types", "custom_fields", "assigned_to_name", "birth_month", "birth_day", "birth_year", "deceased", "deceased_date", "deceased_note", "do_not_contact", "do_not_solicit", "do_not_mail", "do_not_email", "do_not_call", "planned_giving", "board_member", "in_pipeline", "funder_type", "funder_ein", "funder_interests", "funder_cycle", "funder_notes", "capacity_tier", "wealth_rating"];
const LONG = new Set(["notes", "about_them", "funder_notes", "deceased_note"]);   // kept to 500 characters
const side = r => {   // 100 arguments is jsonb_build_object's limit, so in two halves
  const pairs = COLS.map(c => `'${c}', ${LONG.has(c) ? `LEFT(${r}.${c}, 500)` : `${r}.${c}`}`);
  const half = Math.ceil(pairs.length / 2);
  return `jsonb_build_object(${pairs.slice(0, half).join(", ")}) || jsonb_build_object(${pairs.slice(half).join(", ")})`;
};
async function personChanges(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS person_changes (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
      donor_id TEXT NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
      before JSONB NOT NULL, after JSONB NOT NULL,
      audit_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by TEXT NOT NULL, created_by_name TEXT NOT NULL
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_person_changes_donor ON person_changes (org_id, donor_id, created_at DESC)`);
  // created_at is when the statement ran (clock_timestamp), so two changes in one transaction keep their order.
  await pool.query(`
    CREATE OR REPLACE FUNCTION steward_person_changed() RETURNS TRIGGER AS $fn$
    DECLARE
      o JSONB; n JSONB; b JSONB; a JSONB; said TEXT; who TEXT; who_name TEXT;
    BEGIN
      IF NEW.erased_at IS NOT NULL OR NEW.staged_import_id IS NOT NULL OR current_setting('steward.seeding', true) = 'on' THEN RETURN NULL; END IF;
      -- going to the trash, or merged into someone else, is its own line; what that clears on the way out is not an edit
      IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
      o := ${side("OLD")}; n := ${side("NEW")};
      -- empty and absent are the same nothing
      SELECT jsonb_object_agg(k, o->k), jsonb_object_agg(k, n->k) INTO b, a FROM jsonb_object_keys(n) k
       WHERE NULLIF(COALESCE(o->>k, ''), '') IS DISTINCT FROM NULLIF(COALESCE(n->>k, ''), '')
         AND NOT (COALESCE(o->>k, '') IN ('', '[]', '{}', 'false') AND COALESCE(n->>k, '') IN ('', '[]', '{}', 'false'));
      IF a IS NULL THEN RETURN NULL; END IF;
      said := left(current_query(), 260);
      who := COALESCE(NULLIF(substring(said from '^/\\*steward who=([^ ]*)'), ''), 'system:steward');
      SELECT COALESCE(NULLIF(name, ''), 'A team member') INTO who_name FROM users WHERE id = who AND org_id = NEW.org_id;
      INSERT INTO person_changes (id, org_id, donor_id, before, after, audit_id, created_at, created_by, created_by_name)
      VALUES ('pc_' || substr(md5(random()::text || clock_timestamp()::text || NEW.id), 1, 20), NEW.org_id, NEW.id, b, a,
              NULLIF(substring(said from '^/\\*steward who=[^ ]* row=([^ ]*)'), ''), clock_timestamp(), who,
              COALESCE(who_name, CASE WHEN who LIKE 'support:%' THEN 'Steward support' WHEN who LIKE 'key:%' THEN 'An API key'
                WHEN who LIKE 'portal:%' THEN 'The donor, through the portal' ELSE 'Steward' END));
      RETURN NULL;
    END $fn$ LANGUAGE plpgsql`);
  // A trigger's columns and rule can change with a build, so it is made again only when they differ (no lock at an ordinary boot).
  const sees = COLS.join(", ");
  const made = await pool.query(`SELECT obj_description(oid, 'pg_trigger') AS d FROM pg_trigger WHERE tgname = 'trg_person_changed' AND tgrelid = 'donors'::regclass`);
  if (made.rows[0] && made.rows[0].d === sees) return;
  await pool.query(`
    DROP TRIGGER IF EXISTS trg_person_changed ON donors;
    CREATE TRIGGER trg_person_changed AFTER UPDATE OF ${sees} ON donors FOR EACH ROW
      WHEN ((${COLS.map(c => `OLD.${c}`).join(", ")}) IS DISTINCT FROM (${COLS.map(c => `NEW.${c}`).join(", ")}))
      EXECUTE FUNCTION steward_person_changed();
    COMMENT ON TRIGGER trg_person_changed ON donors IS '${sees}'`);
}
async function run(pool) {
  await personChanges(pool);
  await pool.query(`ALTER TABLE imports ADD COLUMN IF NOT EXISTS undo_carry JSONB`);
  await pool.query(`ALTER TABLE sheet_import_jobs ADD COLUMN IF NOT EXISTS rows INTEGER NOT NULL DEFAULT 0`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_deleted_records_record ON deleted_records (org_id, table_name, record_id, created_at DESC)`);
}

module.exports = { run, COLS };
