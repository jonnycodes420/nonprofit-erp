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
//   · `theirs` is what somebody has said themselves since, by name ("phone", "role:volunteer", "tag:choir", "custom:shirt"),
//     even when it reads the same as the file's: she took "no calls" off and put it on again. A second trigger writes it for
//     every change that isn't an import's or an undo's (`steward.changed_by`), and a merge says what the other record held.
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
const LISTS = new Set(["person_types", "tags", "custom_fields"]);
// Follows its block back, but is not itself a sign that somebody changed it.
const FOLLOWS = new Set(["email_unreachable", "email_unreachable_at", "email_unreachable_reason", "address_unmailable_at"]);

async function run(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS import_person_changes (
      org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
      import_id TEXT NOT NULL,
      donor_id TEXT NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
      before JSONB NOT NULL, after JSONB NOT NULL DEFAULT '{}'::jsonb, theirs JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      saved_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (org_id, import_id, donor_id)
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_import_person_changes_donor ON import_person_changes (donor_id)`);
  // Undo asks whether each person's address unsubscribed, and every reader compares it in lower case.
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_email_suppressions_lower ON email_suppressions (LOWER(email))`);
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
  // "donor" is left out: a gift gives it, and Undo looks at the gifts. A person outranks a merge, whose word goes if it is undone.
  const text = r => `steward_text_list(${r}.tags)`, custom = r => `CASE WHEN jsonb_typeof(${r}.custom_fields) = 'object' THEN ${r}.custom_fields ELSE '{}'::jsonb END`;
  await pool.query(`
    CREATE OR REPLACE FUNCTION steward_person_said_since() RETURNS TRIGGER AS $fn$
    DECLARE who TEXT := COALESCE(NULLIF(current_setting('steward.changed_by', true), ''), 'someone'); t JSONB := '{}'::jsonb;
    BEGIN
      IF who = 'undo' OR NEW.erased_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM import_person_changes WHERE donor_id = NEW.id) THEN RETURN NULL; END IF;
      ${BLOCKS.filter(b => !LISTS.has(b[0])).map(b => [b[0], b.filter(c => !FOLLOWS.has(c))]).map(([k, cols]) => `IF (${cols.map(c => `OLD.${c}`).join(", ")}) IS DISTINCT FROM (${cols.map(c => `NEW.${c}`).join(", ")}) THEN t := t || jsonb_build_object('${k}', who); END IF;`).join("\n      ")}
      IF NEW.person_types IS DISTINCT FROM OLD.person_types AND jsonb_typeof(NEW.person_types) = 'array' THEN
        t := t || COALESCE((SELECT jsonb_object_agg('role:' || r, who) FROM jsonb_array_elements_text(NEW.person_types) r
              WHERE r <> 'donor' AND NOT jsonb_exists(COALESCE(OLD.person_types, '[]'::jsonb), r)), '{}'::jsonb); END IF;
      IF NEW.tags IS DISTINCT FROM OLD.tags THEN
        t := t || COALESCE((SELECT jsonb_object_agg('tag:' || LOWER(g), who) FROM jsonb_array_elements_text(${text("NEW")}) g
              WHERE LOWER(g) NOT IN (SELECT LOWER(o) FROM jsonb_array_elements_text(${text("OLD")}) o)), '{}'::jsonb); END IF;
      IF NEW.custom_fields IS DISTINCT FROM OLD.custom_fields THEN
        t := t || COALESCE((SELECT jsonb_object_agg('custom:' || e.k, who) FROM jsonb_each_text(${custom("NEW")}) AS e(k, v)
              WHERE e.v IS DISTINCT FROM (${custom("OLD")}) ->> e.k), '{}'::jsonb); END IF;
      IF t <> '{}'::jsonb THEN UPDATE import_person_changes c SET theirs = CASE WHEN who = 'someone' THEN c.theirs || t ELSE t || c.theirs END WHERE c.donor_id = NEW.id; END IF;
      RETURN NULL;
    END $fn$ LANGUAGE plpgsql`);
  // Each is made again only when its columns differ, so an ordinary boot takes no lock on donors.
  for (const [name, cols, when, fn] of [["trg_person_import_saved", COLS, "<> ''", "steward_person_import_saved"], ["trg_person_said_since", COLS.filter(c => !FOLLOWS.has(c)), "= ''", "steward_person_said_since"]]) {
    const sees = cols.join(", ");
    const made = await pool.query(`SELECT obj_description(oid, 'pg_trigger') AS d FROM pg_trigger WHERE tgname = '${name}' AND tgrelid = 'donors'::regclass`);
    if (made.rows[0] && made.rows[0].d === sees) continue;
    await pool.query(`
      DROP TRIGGER IF EXISTS ${name} ON donors;
      CREATE TRIGGER ${name} AFTER UPDATE OF ${sees} ON donors FOR EACH ROW
        WHEN (COALESCE(current_setting('steward.import_id', true), '') ${when}) EXECUTE FUNCTION ${fn}();
      COMMENT ON TRIGGER ${name} ON donors IS '${sees}'`);
  }
}

module.exports = { run, BLOCKS, COLS, LISTS, FOLLOWS };
