// server/db/ddl/builds/2026-12-21-fix75.js · FIX-75 item 3. THE NAMES AN ORG WAS CALLED BEFORE.
//
// A draft written before a rename names the org as it was ("Staging walk (made-up people)", 383 of 406 open drafts on
// staging after it became Alderwick Woods Trust). server/drafts/signedBy.js says a former name as the current one when a
// draft is drawn, so it needs the former names: orgs.former_names, kept by a trigger on EVERY rename (a route, a script or
// a seed alike). Names from before this file are read from the drafts themselves (signedBy.js). Additive; no row written.
async function run(pool) {
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS former_names TEXT[] NOT NULL DEFAULT ARRAY[]::text[]`);
  await pool.query(`CREATE OR REPLACE FUNCTION orgs_keep_former_name() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.name IS DISTINCT FROM OLD.name AND COALESCE(TRIM(OLD.name), '') <> '' AND NOT (OLD.name = ANY(COALESCE(NEW.former_names, ARRAY[]::text[]))) THEN
        NEW.former_names := array_append(COALESCE(NEW.former_names, ARRAY[]::text[]), OLD.name);
      END IF;
      RETURN NEW;
    END $$`);
  await pool.query(`DROP TRIGGER IF EXISTS orgs_former_name ON orgs`);
  await pool.query(`CREATE TRIGGER orgs_former_name BEFORE UPDATE OF name ON orgs FOR EACH ROW EXECUTE FUNCTION orgs_keep_former_name()`);
}

module.exports = { run };
