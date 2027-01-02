// server/db/changes/2027-01-02-fix273.js · FIX-273. WHAT THE SCREENS NEED TO TELL A SILENCE FROM A FAILURE.
//   giving_recurring.missed_told    the company itself said the payment failed. False: it only didn't come
//   giving_recurring.missed_charge  and it was a charge that failed, not a plan paused or canceled there
//   giving_sources.quiet_task_id    the office task the last "stopped working" opened, so it can close when that is over
exports.run = async db => {
  await db.query(`ALTER TABLE giving_recurring ADD COLUMN IF NOT EXISTS missed_told BOOLEAN NOT NULL DEFAULT FALSE`);
  await db.query(`ALTER TABLE giving_recurring ADD COLUMN IF NOT EXISTS missed_charge BOOLEAN NOT NULL DEFAULT FALSE`);
  await db.query(`ALTER TABLE giving_sources ADD COLUMN IF NOT EXISTS quiet_task_id TEXT`);
};
