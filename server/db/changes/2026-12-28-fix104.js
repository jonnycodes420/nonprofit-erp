// server/db/changes/2026-12-28-fix104.js · FIX-104. SOMEBODY MARKED DO NOT EMAIL STAYS MARKED WHEN THEY COME BACK.
//
// She marked somebody do not email and later deleted them. They registered for an event, or an import or a connected app sent
// them in, and the new record had no marks. 35 statements add a person, so the rule is here, on the table: every door has it,
// the ones nobody has written yet too.
//
//   trg_new_person_keeps_marks   BEFORE INSERT, each row with an email: the do-not marks of deleted records with that address.
//   trg_kept_marks_line          AFTER INSERT, once a statement: one timeline line for each new row that kept some.
//
// Whose marks: same organization, same email (capitals and outside spaces aside), deleted, not erased, not a staged import's
// hidden person, and not somebody an import made and its Undo took away (a wrong "opted out" column would mark them for good).
// A record merged into another reads the kept one's marks as well, unless that one was erased.
//   · The do-nots, "never send automatic email" and the client mark come from anybody at the address, the careful way round.
//   · Deceased is a fact about one person, so only from the same name: a widow at a shared address is not marked deceased.
//   · A mark is only ever added, and only when the person is: one she takes off afterwards stays off.
//   · The client mark is private. It is carried, and neither the line nor marks_kept says so.
//
// donors.marks_kept_at is when marks were kept, marks_kept which, in the line's own words. server/core/onlinePerson.js sets the
// same two for a mark only a monthly plan knows of, so there is one line, written here, and never two.
// Each look-up below finds its few rows by the email or the id first, and asks whose organization they are after (OFFSET 0 keeps
// it that way round). Asked together, Postgres may read by organization instead: for one it has no statistics on yet, as in a
// first import, it read all their deleted people again for every new one, and 20,000 took 90 seconds.
// These functions run for every person added. Nothing about the old record is said: not its name, its owner or its day.
"use strict";

// The marks anybody at the address passes on, and the line's words for each.
const DO_NOTS = [["do_not_contact", "do not contact"], ["do_not_solicit", "do not solicit"], ["do_not_mail", "do not mail"], ["do_not_email", "do not email"],
  ["do_not_call", "do not call"], ["auto_email_never", "never send automatic email"]];
const WORDS = [...DO_NOTS.map(([, w]) => w), "email not reaching them", "deceased"];
const list = a => a.map(w => `'${w}'`).join(", ");

exports.run = async db => {
  await db.query(`ALTER TABLE donors ADD COLUMN IF NOT EXISTS marks_kept_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS marks_kept TEXT`);

  await db.query(`
    CREATE OR REPLACE FUNCTION steward_taken_by_undo(org TEXT, person TEXT) RETURNS BOOLEAN AS $fn$
      SELECT EXISTS (SELECT 1 FROM (SELECT * FROM deleted_records WHERE record_id = person AND table_name = 'donors' AND restored_at IS NULL OFFSET 0) r
                      WHERE r.org_id = org AND (r.row_data ->> '__created') = 'true')
    $fn$ LANGUAGE sql STABLE`);

  await db.query(`
    CREATE OR REPLACE FUNCTION steward_new_person_keeps_marks() RETURNS TRIGGER AS $fn$
    DECLARE
      e TEXT := LOWER(TRIM(NEW.email)); called TEXT := LOWER(TRIM(NEW.name));
      old donors%ROWTYPE; r donors%ROWTYPE; at_id TEXT; next_id TEXT; both_of donors[]; kept TEXT[] := '{}';
    BEGIN
      IF e = '' THEN RETURN NEW; END IF;
      FOR old IN SELECT * FROM (SELECT * FROM donors WHERE LOWER(TRIM(email)) = e AND deleted_at IS NOT NULL OFFSET 0) d
                  WHERE d.org_id = NEW.org_id AND d.erased_at IS NULL AND d.staged_import_id IS NULL ORDER BY d.deleted_at DESC, d.id LOOP
        CONTINUE WHEN steward_taken_by_undo(old.org_id, old.id);
        both_of := ARRAY[old];
        -- merged since: the record at the end of the chain, in whatever state
        at_id := old.id;
        FOR k IN 1..10 LOOP
          SELECT m.kept_id INTO next_id FROM (SELECT * FROM donor_merges WHERE merged_id = at_id AND undone_at IS NULL OFFSET 0) m
            WHERE m.org_id = NEW.org_id ORDER BY m.created_at DESC LIMIT 1;
          EXIT WHEN next_id IS NULL;
          at_id := next_id;
        END LOOP;
        IF at_id <> old.id THEN
          SELECT * INTO r FROM (SELECT * FROM donors WHERE id = at_id OFFSET 0) d WHERE d.org_id = NEW.org_id;
          CONTINUE WHEN r.erased_at IS NOT NULL;
          IF r.id IS NOT NULL AND NOT steward_taken_by_undo(r.org_id, r.id) THEN both_of := both_of || r; END IF;
        END IF;
        FOREACH r IN ARRAY both_of LOOP
          ${DO_NOTS.map(([c, w]) => `IF r.${c} IS TRUE AND NEW.${c} IS NOT TRUE THEN NEW.${c} := true; kept := kept || '${w}'::text;${c !== "auto_email_never" ? "" : `
            NEW.auto_email_by := 'system:kept-marks'; NEW.auto_email_by_name := 'Steward'; NEW.auto_email_at := NOW();`} END IF;`).join("\n          ")}
          IF r.is_client IS TRUE THEN NEW.is_client := true; END IF;
          IF r.email_unreachable IS TRUE AND NEW.email_unreachable IS NOT TRUE AND LOWER(TRIM(r.email)) = e THEN
            NEW.email_unreachable := true; NEW.email_unreachable_at := r.email_unreachable_at; NEW.email_unreachable_reason := r.email_unreachable_reason;
            kept := kept || 'email not reaching them'::text; END IF;
          IF r.deceased IS TRUE AND NEW.deceased IS NOT TRUE AND called <> '' AND LOWER(TRIM(r.name)) = called THEN
            NEW.deceased := true; NEW.deceased_date := COALESCE(NEW.deceased_date, r.deceased_date); kept := kept || 'deceased'::text; END IF;
        END LOOP;
      END LOOP;
      IF kept <> '{}' THEN
        NEW.marks_kept_at := NOW();
        kept := kept || COALESCE(string_to_array(NEW.marks_kept, ', '), '{}');
        NEW.marks_kept := (SELECT STRING_AGG(w, ', ' ORDER BY n) FROM UNNEST(ARRAY[${list(WORDS)}]) WITH ORDINALITY AS t(w, n) WHERE w = ANY(kept));
      END IF;
      RETURN NEW;
    END $fn$ LANGUAGE plpgsql`);

  // The organization's day. A zone Postgres can't read is New York's, as everywhere else in Steward (shared/numbers/orgTime.js),
  // and never stops a person from being saved.
  await db.query(`
    CREATE OR REPLACE FUNCTION steward_day_in(tz TEXT) RETURNS TEXT AS $fn$
    BEGIN
      RETURN TO_CHAR(NOW() AT TIME ZONE COALESCE(NULLIF(tz, ''), 'America/New_York'), 'YYYY-MM-DD');
    EXCEPTION WHEN invalid_parameter_value THEN
      RETURN TO_CHAR(NOW() AT TIME ZONE 'America/New_York', 'YYYY-MM-DD');
    END $fn$ LANGUAGE plpgsql STABLE`);

  // marks_kept_at = NOW(): kept by this very insert, so a row put back from a copy says nothing twice.
  await db.query(`
    CREATE OR REPLACE FUNCTION steward_kept_marks_line() RETURNS TRIGGER AS $fn$
    BEGIN
      INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by, logged_by_name, metadata)
      SELECT 'i_' || LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 20), n.org_id, n.id, 'activity',
             'Marked ' || n.marks_kept || '. That was on a record in the Trash, so it was kept here.',
             o.day, 'system:kept-marks', 'Steward', jsonb_build_object('line_key', 'marks_kept:' || n.id)
        FROM new_rows n JOIN (SELECT id, steward_day_in(timezone) AS day FROM orgs WHERE id IN (SELECT org_id FROM new_rows WHERE marks_kept_at = NOW())) o ON o.id = n.org_id
       WHERE n.marks_kept_at = NOW() AND n.marks_kept <> '';
      RETURN NULL;
    END $fn$ LANGUAGE plpgsql`);

  await db.query(`DROP TRIGGER IF EXISTS trg_new_person_keeps_marks ON donors`);
  await db.query(`CREATE TRIGGER trg_new_person_keeps_marks BEFORE INSERT ON donors FOR EACH ROW
      WHEN (NEW.email IS NOT NULL AND NEW.erased_at IS NULL) EXECUTE FUNCTION steward_new_person_keeps_marks()`);
  await db.query(`DROP TRIGGER IF EXISTS trg_kept_marks_line ON donors`);
  await db.query(`CREATE TRIGGER trg_kept_marks_line AFTER INSERT ON donors REFERENCING NEW TABLE AS new_rows
      FOR EACH STATEMENT EXECUTE FUNCTION steward_kept_marks_line()`);
};
