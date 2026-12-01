// server/db/ddl/builds/2026-12-01-numbers13.js · NUMBERS-13 item 4. DONE ON THIS WEEK'S FIVE CAN BE TAKEN BACK.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry).
//
//   home_week_five.outcome_id    the insight_outcomes row a Done or Doesn't fit wrote, so Reopen removes that one row
//   home_week_five.replaced_by   the home_week_five row Not now or Doesn't fit brought in, so Reopen takes that person
//                                back out (only while they are still open)
// A row written before this build has neither; Reopen then finds them by the click's moment (server/insights/reopenMoves.js).
// No row is written here.
async function run(pool) {
  await pool.query(`ALTER TABLE home_week_five ADD COLUMN IF NOT EXISTS outcome_id TEXT`);
  await pool.query(`ALTER TABLE home_week_five ADD COLUMN IF NOT EXISTS replaced_by TEXT`);
}
module.exports = { run };
