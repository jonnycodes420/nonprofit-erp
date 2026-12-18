// server/db/ddl/builds/2026-12-18-donor2.js · DONOR-2. THE PAGE EDITOR WITH LAYERS, AND EVERY PUBLIC PAGE IN A LOOK.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   volunteer_slots.min_age         the youngest age the shift takes ("Ages 14+"); NULL means no age is printed
//   volunteer_slots.text_reminder   the sign-up asks for a mobile, and the day-before reminder is drafted for it
//   volunteer_slots.waitlist        a full shift offers Join waitlist (TRUE, as before) or says Full and nothing else
//   volunteer_slots.ask_hours       after the shift, the volunteer is asked to log hours from the link (no password)
//   events.look                     the look the event's public page wears; NULL is the page as it always was
//   events.design                   the event page's own layers (order and what is hidden), as a giving page's design
//   events.draft_design             the same, drafted in the editor until Publish
async function run(pool) {
  await pool.query(`ALTER TABLE volunteer_slots ADD COLUMN IF NOT EXISTS min_age INTEGER`);
  await pool.query(`ALTER TABLE volunteer_slots ADD COLUMN IF NOT EXISTS text_reminder BOOLEAN NOT NULL DEFAULT FALSE`);
  await pool.query(`ALTER TABLE volunteer_slots ADD COLUMN IF NOT EXISTS waitlist BOOLEAN NOT NULL DEFAULT TRUE`);
  await pool.query(`ALTER TABLE volunteer_slots ADD COLUMN IF NOT EXISTS ask_hours BOOLEAN NOT NULL DEFAULT FALSE`);
  await pool.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS look TEXT`);
  await pool.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS design JSONB`);
  await pool.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS draft_design JSONB`);
}
module.exports = { run };
