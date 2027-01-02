// server/db/changes/2027-01-02-fix189.js · FIX-189. AN EMAIL SOMEBODY ASKED US NOT TO CONTACT, BEFORE WE KNOW WHO IT IS.
//
// A file says "ada@example.com, DNC" and nobody in Steward has that email. Nobody is added. What the file said is kept here, one row an
// email and import, and two triggers put it on whoever is added with that email later, or is changed to it, whatever door they come by.
//
//   trg_person_on_a_list          BEFORE INSERT OR UPDATE OF email, email2: the marks. Only ever added, once: a mark somebody took off them
//                                 since the list stays off. An undo and a merge move emails about and say nothing new, so they add none.
//                                 Never on a client. Their second email counts where it is nobody's first (whoseAddress.js's rule).
//                                 steward.ask_lists asks again with the email unchanged (keptAddresses.js onListNow).
//   trg_person_was_on_a_list      AFTER, and after trg_person_said_since (triggers run in the order of their names): one line on the
//                                 timeline, and a row in import_person_changes for each list, so Undo of the list takes the mark off.
//                                 Before it, the mark would read as somebody's own word since, and Undo would leave it.
//
// donors.list_marks_at is when that last happened to them, list_marks which marks, in the line's own words.
// `staged`: the import is still in "Preview first". Nobody is marked from it and no email is stopped by it until it is accepted.
// Both functions run for every person added, so the look-up is one read of the unique index.
"use strict";

const MARKS = [["do_not_contact", "do not contact"], ["do_not_solicit", "do not ask for money"], ["do_not_mail", "do not mail"], ["do_not_email", "do not email"], ["do_not_call", "do not call"]];
const COLS = MARKS.map(([c]) => c);

exports.MARKS = MARKS;
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS kept_address_marks (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    email TEXT NOT NULL CHECK (email = LOWER(TRIM(email)) AND email <> ''),
    ${COLS.map(c => `${c} BOOLEAN NOT NULL DEFAULT false`).join(", ")},
    staged BOOLEAN NOT NULL DEFAULT false,
    import_id TEXT NOT NULL,
    file_name TEXT,
    created_by TEXT NOT NULL,
    created_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS kept_address_marks_one ON kept_address_marks (org_id, email, import_id)`);
  await db.query(`ALTER TABLE donors ADD COLUMN IF NOT EXISTS list_marks_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS list_marks TEXT`);

  // "Dec 28, 2026", in the organization's own day. A zone Postgres can't read is New York's, as in steward_day_in.
  await db.query(`
    CREATE OR REPLACE FUNCTION steward_day_said(t TIMESTAMPTZ, tz TEXT) RETURNS TEXT AS $fn$
    BEGIN
      RETURN TO_CHAR(t AT TIME ZONE COALESCE(NULLIF(tz, ''), 'America/New_York'), 'FMMon FMDD, YYYY');
    EXCEPTION WHEN invalid_parameter_value THEN
      RETURN TO_CHAR(t AT TIME ZONE 'America/New_York', 'FMMon FMDD, YYYY');
    END $fn$ LANGUAGE plpgsql STABLE`);

  await db.query(`
    CREATE OR REPLACE FUNCTION steward_list_emails(d donors) RETURNS TEXT[] AS $fn$
    DECLARE e TEXT := COALESCE(LOWER(TRIM(d.email)), ''); e2 TEXT := COALESCE(LOWER(TRIM(d.email2)), '');
    BEGIN
      IF e2 <> '' AND e2 <> e AND NOT EXISTS (SELECT 1 FROM (SELECT * FROM donors WHERE LOWER(email) = e2 AND deleted_at IS NULL OFFSET 0) o   -- by the email first, as in 2026-12-28-fix104.js
          WHERE o.org_id = d.org_id AND o.id <> d.id AND o.erased_at IS NULL)
        THEN RETURN ARRAY_REMOVE(ARRAY[e, e2], ''); END IF;
      RETURN ARRAY_REMOVE(ARRAY[e], '');
    END $fn$ LANGUAGE plpgsql STABLE`);

  await db.query(`
    CREATE OR REPLACE FUNCTION steward_person_on_a_list() RETURNS TRIGGER AS $fn$
    DECLARE r RECORD; got TEXT[] := '{}'; es TEXT[]; off_since TEXT[] := '{}';
    BEGIN
      IF NEW.is_client IS TRUE THEN RETURN NEW; END IF;
      IF TG_OP = 'INSERT' THEN
        -- a row put back from a copy has been through here
        IF NEW.list_marks_at IS NOT NULL THEN RETURN NEW; END IF;
      ELSIF (ROW(LOWER(TRIM(NEW.email)), LOWER(TRIM(NEW.email2))) IS NOT DISTINCT FROM ROW(LOWER(TRIM(OLD.email)), LOWER(TRIM(OLD.email2)))
             AND COALESCE(current_setting('steward.ask_lists', true), '') <> 'on') OR COALESCE(current_setting('steward.changed_by', true), '') <> '' THEN RETURN NEW;
      END IF;
      es := steward_list_emails(NEW);
      IF es = '{}' THEN RETURN NEW; END IF;
      SELECT COUNT(*) AS n, MAX(created_at) AS at, ${COLS.map(c => `COALESCE(bool_or(${c}), false) AS ${c}`).join(", ")} INTO r
        FROM kept_address_marks WHERE org_id = NEW.org_id AND email = ANY(es) AND NOT staged;
      IF r.n = 0 THEN RETURN NEW; END IF;
      IF TG_OP = 'UPDATE' THEN
        SELECT COALESCE(ARRAY_AGG(DISTINCT x.k), '{}') INTO off_since FROM person_changes p, jsonb_each_text(p.after) AS x(k, v)
         WHERE p.org_id = NEW.org_id AND p.donor_id = NEW.id AND p.created_at > r.at AND x.v = 'false';
      END IF;
      ${MARKS.map(([c, w]) => `IF r.${c} AND NEW.${c} IS NOT TRUE AND NOT '${c}' = ANY(off_since) THEN NEW.${c} := true; got := got || '${w}'::text; END IF;`).join("\n      ")}
      IF got <> '{}' THEN NEW.list_marks_at := NOW(); NEW.list_marks := ARRAY_TO_STRING(got, ', '); END IF;
      RETURN NEW;
    END $fn$ LANGUAGE plpgsql`);

  await db.query(`
    CREATE OR REPLACE FUNCTION steward_person_was_on_a_list() RETURNS TRIGGER AS $fn$
    DECLARE es TEXT[] := steward_list_emails(NEW); got TEXT[] := STRING_TO_ARRAY(NEW.list_marks, ', '); cols TEXT[]; imp TEXT := COALESCE(current_setting('steward.import_id', true), '');
    BEGIN
      IF TG_OP = 'UPDATE' THEN IF OLD.list_marks_at IS NOT DISTINCT FROM NEW.list_marks_at THEN RETURN NULL; END IF; END IF;
      SELECT ARRAY_AGG(v.c) INTO cols FROM (VALUES ${MARKS.map(([c, w]) => `('${c}', '${w}')`).join(", ")}) AS v(c, w) WHERE v.w = ANY(got);
      INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by, logged_by_name, import_id, metadata)
      SELECT 'i_' || LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 20), NEW.org_id, NEW.id, 'activity',
             'Marked ' || NEW.list_marks || '. This email was on a list you imported on ' || steward_day_said(k.created_at, o.timezone) || COALESCE(' (' || NULLIF(k.file_name, '') || ')', '') || '.',
             steward_day_in(o.timezone), 'system:kept-marks', 'Steward', k.import_id, jsonb_build_object('line_key', 'list_marks:' || NEW.id)
        FROM (SELECT * FROM kept_address_marks WHERE org_id = NEW.org_id AND email = ANY(es) AND NOT staged
                 AND (${MARKS.map(([c]) => `(${c} AND '${c}' = ANY(cols))`).join(" OR ")}) ORDER BY created_at DESC, id LIMIT 1) k JOIN orgs o ON o.id = k.org_id;
      -- the import now giving them this email didn't say the mark, so its own Undo isn't what takes it off
      IF imp <> '' THEN UPDATE import_person_changes SET before = before - cols, after = after - cols WHERE org_id = NEW.org_id AND donor_id = NEW.id AND import_id = imp; END IF;
      INSERT INTO import_person_changes AS c (org_id, import_id, donor_id, before, after, saved_at)
      SELECT NEW.org_id, k.import_id, NEW.id, jsonb_build_object('stage', NEW.stage, 'person_types', NEW.person_types) || m.b, m.a, clock_timestamp()
        FROM (SELECT import_id, ${COLS.map(c => `bool_or(${c}) AS ${c}`).join(", ")} FROM kept_address_marks WHERE org_id = NEW.org_id AND email = ANY(es) AND NOT staged GROUP BY import_id) k
        CROSS JOIN LATERAL (SELECT jsonb_object_agg(v.c, false) AS b, jsonb_object_agg(v.c, true) AS a
                              FROM (VALUES ${COLS.map(c => `('${c}', k.${c})`).join(", ")}) AS v(c, is_on) WHERE v.is_on AND v.c = ANY(cols)) m
       WHERE m.a IS NOT NULL
      ON CONFLICT (org_id, import_id, donor_id) DO UPDATE SET before = EXCLUDED.before || c.before, after = c.after || EXCLUDED.after, saved_at = EXCLUDED.saved_at;
      RETURN NULL;
    END $fn$ LANGUAGE plpgsql`);

  await db.query(`DROP TRIGGER IF EXISTS trg_person_on_a_list ON donors`);
  await db.query(`CREATE TRIGGER trg_person_on_a_list BEFORE INSERT OR UPDATE OF email, email2 ON donors FOR EACH ROW
      WHEN ((NEW.email IS NOT NULL OR NEW.email2 IS NOT NULL) AND NEW.erased_at IS NULL) EXECUTE FUNCTION steward_person_on_a_list()`);
  await db.query(`DROP TRIGGER IF EXISTS trg_person_was_on_a_list ON donors`);
  await db.query(`CREATE TRIGGER trg_person_was_on_a_list AFTER INSERT OR UPDATE OF email, email2 ON donors FOR EACH ROW
      WHEN (NEW.list_marks_at = NOW()) EXECUTE FUNCTION steward_person_was_on_a_list()`);
};
