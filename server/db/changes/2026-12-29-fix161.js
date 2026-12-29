// server/db/changes/2026-12-29-fix161.js · FIX-161. HOW MANY RECURRING PLANS AN ERASURE LEFT RUNNING.
//
// A count, never whose. Empty on every record from before this: nobody counted them.
exports.run = async db => {
  await db.query(`ALTER TABLE erasure_records ADD COLUMN IF NOT EXISTS plans_left INTEGER`);
};
