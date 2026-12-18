// server/db/ddl/builds/2026-12-18-onboard6.js · ONBOARD-6. THE JANUARY 1 CHECKS ON /ops.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   january_checks   one run of the six checks (charge, statements, data, thank-yous, mail, people) over every org with
//                    a January charge or a statement run. `result` is what the card draws, every line and the rows
//                    behind it, as the run computed them. `kind` is 'morning' (the 6 AM ET job, once per New York day,
//                    claimed by the partial unique index) or 'recheck' (Jonathan's button). Nothing reads it but /ops.
async function run(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS january_checks (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      day TEXT NOT NULL,
      ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      result JSONB NOT NULL,
      created_by TEXT NOT NULL,
      created_by_name TEXT
    )`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_january_checks_morning ON january_checks (day) WHERE kind = 'morning'`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_january_checks_ran ON january_checks (ran_at DESC)`);
}

module.exports = { run };
