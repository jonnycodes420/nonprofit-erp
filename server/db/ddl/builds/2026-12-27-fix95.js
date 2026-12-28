// 2026-12-27-fix95.js · FIX-95. WHAT AN IMPORT CHANGED ON SOMEONE WHO WAS ALREADY HERE: WHAT WAS THERE, AND WHAT IT WROTE.
//
// Undo wrote the old value over whatever was there, so a phone she corrected after the import was blanked. It can't tell
// without knowing what the import wrote. One row a person and import now holds both (server/core/importPeople.js reads it).
//
//   · Written by a trigger, in the import's own transaction, so no door has to remember to and none is trusted to send it
//     back: a door says which import it is once (`steward.import_id`, for that transaction only) and every change it makes
//     to someone it did not create is kept. The workbook's six fill-ins had never been saved at all.
//   · A block goes together: a phone and its "doesn't work" mark, the whole address. If any part changed, all of it is kept.
//   · `before` is what was there first, `after` what the import wrote last, `saved_at` when that was.
//   · It holds emails, phones and addresses. An erasure deletes the person's rows (server/donors/personData.js), a permanent
//     deletion of the person or the organization takes them (ON DELETE CASCADE), and an undone import's go once it is done.
//   · imports.keeps_people is NULL on every import from before this build, so Undo knows which ones kept nothing.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
"use strict";

// The columns an import may change on a person, by what goes together. The first of each names its block.
const BLOCKS = [
  ["email", "email_unreachable", "email_unreachable_at", "email_unreachable_reason"],
  ["phone", "phone_unreachable", "phone_unreachable_reason"],
  ["address", "address2", "city", "state", "zip", "country", "address_unmailable", "address_unmailable_reason", "address_unmailable_at"],
  ["birth_month", "birth_day", "birth_year"],
  ["wealth_rating", "wealth_rating_set_at", "wealth_rating_set_by", "wealth_rating_set_by_name"],
  ["deceased", "deceased_date", "deceased_note", "deceased_marked_by"],
  ["imported_sustainer", "imported_sustainer_amount"],
  ...["name", "middle_name", "suffix", "salutation", "spouse_name", "contact_name", "employer", "email2", "mobile", "about_them", "notes", "donor_type",
    "board_member", "planned_giving", "external_donor_id", "external_donor_ids", "household_id", "do_not_contact", "do_not_solicit", "do_not_mail",
    "do_not_email", "do_not_call", "person_types", "tags", "custom_fields"].map(c => [c]),
];
const COLS = BLOCKS.flat();

async function run(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS import_person_changes (
      org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
      import_id TEXT NOT NULL,
      donor_id TEXT NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
      before JSONB NOT NULL, after JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      saved_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (org_id, import_id, donor_id)
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_import_person_changes_donor ON import_person_changes (donor_id)`);
  await pool.query(`ALTER TABLE imports ADD COLUMN IF NOT EXISTS keeps_people BOOLEAN`);
  await pool.query(`ALTER TABLE imports ALTER COLUMN keeps_people SET DEFAULT true`);
  // A list kept as text (tags). A person whose text isn't a list reads as none, so one bad row can't stop an undo.
  await pool.query(`
    CREATE OR REPLACE FUNCTION steward_text_list(v TEXT) RETURNS JSONB AS $fn$
    DECLARE j JSONB;
    BEGIN
      j := v::jsonb;
      RETURN CASE WHEN jsonb_typeof(j) = 'array' THEN j ELSE '[]'::jsonb END;
    EXCEPTION WHEN others THEN RETURN '[]'::jsonb;
    END $fn$ LANGUAGE plpgsql STABLE`);
  const obj = (r, cols) => `jsonb_build_object(${cols.map(c => `'${c}', ${r}.${c}`).join(", ")})`;
  await pool.query(`
    CREATE OR REPLACE FUNCTION steward_person_import_saved() RETURNS TRIGGER AS $fn$
    DECLARE imp TEXT := current_setting('steward.import_id', true); b JSONB := '{}'::jsonb; a JSONB := '{}'::jsonb;
    BEGIN
      -- someone this import made is taken away whole; an erased person's details are never kept
      IF NEW.created_import_id IS NOT DISTINCT FROM imp OR NEW.volunteer_import_id IS NOT DISTINCT FROM imp OR NEW.erased_at IS NOT NULL THEN RETURN NULL; END IF;
      ${BLOCKS.map(cols => `IF (${cols.map(c => `OLD.${c}`).join(", ")}) IS DISTINCT FROM (${cols.map(c => `NEW.${c}`).join(", ")}) THEN
        b := b || ${obj("OLD", cols)}; a := a || ${obj("NEW", cols)}; END IF;`).join("\n      ")}
      IF a = '{}'::jsonb THEN RETURN NULL; END IF;
      INSERT INTO import_person_changes AS c (org_id, import_id, donor_id, before, after)
      VALUES (NEW.org_id, imp, NEW.id, jsonb_build_object('stage', OLD.stage, 'person_types', OLD.person_types) || b, a)
      ON CONFLICT (org_id, import_id, donor_id) DO UPDATE SET before = EXCLUDED.before || c.before, after = c.after || EXCLUDED.after, saved_at = clock_timestamp();
      RETURN NULL;
    END $fn$ LANGUAGE plpgsql`);
  // Made again only when the columns differ, so an ordinary boot takes no lock on donors.
  const sees = COLS.join(", ");
  const made = await pool.query(`SELECT obj_description(oid, 'pg_trigger') AS d FROM pg_trigger WHERE tgname = 'trg_person_import_saved' AND tgrelid = 'donors'::regclass`);
  if (made.rows[0] && made.rows[0].d === sees) return;
  await pool.query(`
    DROP TRIGGER IF EXISTS trg_person_import_saved ON donors;
    CREATE TRIGGER trg_person_import_saved AFTER UPDATE OF ${sees} ON donors FOR EACH ROW
      WHEN (COALESCE(current_setting('steward.import_id', true), '') <> '') EXECUTE FUNCTION steward_person_import_saved();
    COMMENT ON TRIGGER trg_person_import_saved ON donors IS '${sees}'`);
}

module.exports = { run, BLOCKS, COLS };
