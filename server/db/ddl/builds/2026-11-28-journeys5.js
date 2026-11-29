// JOURNEYS-5 · a gift started and not finished becomes a step for a person.
// The unfinished-gift sweep (server/give/giftStartSteps.js) opens one task per
// started gift on the person's Thread; `gift_start_id` names the start, and the
// index makes the sweep's insert happen once however often it runs.
async function run(pool) {
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS gift_start_id TEXT`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_tasks_gift_start ON tasks (org_id, gift_start_id) WHERE gift_start_id IS NOT NULL`);
}

module.exports = { run };
