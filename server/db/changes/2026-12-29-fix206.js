// server/db/changes/2026-12-29-fix206.js · FIX-206. AN ADD TO A JOURNEY THAT CAN BE FINISHED, AND UNDONE WHOLE.
//
// undone_people    how many an Undo has taken out so far, so one that was cut off carries on and says the whole number
// undo_started_at  the moment Undo was first pressed: nobody else is started by that add from then on
// came_from        which button made it (page, why; null: the Donors list)
// ask_key          the people and the choice behind an id, so the same press twice is one add (null: made before this build)
exports.run = async db => {
  await db.query(`ALTER TABLE journey_batches ADD COLUMN IF NOT EXISTS undone_people INT NOT NULL DEFAULT 0`);
  await db.query(`ALTER TABLE journey_batches ADD COLUMN IF NOT EXISTS undo_started_at TIMESTAMPTZ`);
  await db.query(`ALTER TABLE journey_batches ADD COLUMN IF NOT EXISTS came_from TEXT`);
  await db.query(`ALTER TABLE journey_batches ADD COLUMN IF NOT EXISTS ask_key TEXT`);
};
