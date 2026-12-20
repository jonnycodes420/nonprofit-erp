// server/db/ddl/builds/2026-12-19-comms4.js · COMMS-4. THE LOOK NEW PAGES AND EMAILS START IN.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   portal_settings.page_look   the look picked under Brand and photos (shared/looks.js LOOK_KEYS); empty
//                               means nobody picked one, and a new page starts in Classic as it always has
async function run(pool) {
  await pool.query(`ALTER TABLE portal_settings ADD COLUMN IF NOT EXISTS page_look TEXT`);
}
module.exports = { run };
