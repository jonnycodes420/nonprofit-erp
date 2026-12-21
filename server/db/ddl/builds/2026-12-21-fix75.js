// server/db/ddl/builds/2026-12-21-fix75.js · FIX-75 item 3. THE NAMES AN ORG WAS CALLED BEFORE.
//
// A draft written before a rename names the org as it was ("Staging walk (made-up people)", 383 of 406 open drafts on
// staging after it became Alderwick Woods Trust). server/core/signedBy.js says a former name as the current one when a
// draft is drawn, so it needs the former names: orgs.former_names, kept by a trigger on EVERY rename (a route, a script or
// a seed alike). Names from before the trigger are read once from the drafts they left (as MONEY-2's build backfilled its
// column): the closing line a plain thank-you was written with ("With thanks,\n<org name>", shared/draftNote.js wrap) when
// it is not the org's name today and nobody on staff. No draft is changed.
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
  await pool.query(`
    WITH tails AS (
      SELECT DISTINCT t.org_id, TRIM(SPLIT_PART(t.body, E'With thanks,\\n', 2)) AS was
        FROM thank_you_drafts t
       WHERE t.voice = 'default' AND t.sent_at IS NULL AND t.body LIKE E'%With thanks,\\n%'),
    found AS (
      SELECT x.org_id, ARRAY_AGG(DISTINCT x.was) AS names
        FROM tails x JOIN orgs o ON o.id = x.org_id
       WHERE x.was <> '' AND POSITION(E'\\n' IN x.was) = 0 AND LENGTH(x.was) BETWEEN 4 AND 200
         AND x.was <> o.name AND x.was <> COALESCE(o.legal_name, '')
         AND NOT EXISTS (SELECT 1 FROM users u WHERE u.org_id = x.org_id AND (u.name = x.was OR u.sign_name = x.was))
         AND NOT EXISTS (SELECT 1 FROM portal_settings p WHERE p.org_id = x.org_id AND p.display_name = x.was)
       GROUP BY x.org_id)
    UPDATE orgs o SET former_names = ARRAY(SELECT DISTINCT UNNEST(o.former_names || f.names))
      FROM found f WHERE f.org_id = o.id AND NOT (f.names <@ o.former_names)`);
}

module.exports = { run };
