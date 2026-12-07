// server/db/ddl/builds/2026-12-06-honest9.js · HONEST-9 item 3. A CHECK THAT RAN AND HAD NOTHING TO MEASURE IS "QUIET".
//
// Additive only: the state list widens, nothing is taken away. `pool` is part7's DDL session (a short lock_timeout and
// a retry). The constraint is replaced NOT VALID (no scan under the table lock) and then validated, which reads the
// rows without stopping the once-a-minute writes. Every stored row is already one of the old four, so it validates.
//
//   status_checks.state   up | quiet | degraded | down | unknown   (server/connections/proof.js QUIET)
// No row is written here.
async function run(pool) {
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'status_checks_state'
               AND pg_get_constraintdef(oid) NOT LIKE '%quiet%') THEN
      ALTER TABLE status_checks DROP CONSTRAINT status_checks_state;
      ALTER TABLE status_checks ADD CONSTRAINT status_checks_state CHECK (state IN ('up','quiet','degraded','down','unknown')) NOT VALID;
    END IF; END $$`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'status_checks_state' AND NOT convalidated) THEN
      ALTER TABLE status_checks VALIDATE CONSTRAINT status_checks_state;
    END IF; END $$`);
}

module.exports = { run };
