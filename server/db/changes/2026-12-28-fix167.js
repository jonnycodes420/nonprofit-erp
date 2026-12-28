// server/db/changes/2026-12-28-fix167.js · FIX-167. WHOSE PLACE IN A SEQUENCE CAN BE TRUSTED.
//
// Until this build the older hourly job also sent the builder's sequences and counted through every track's emails together, so a
// saved place could mean another track's email. Everybody enrolled before this says false, and nobody is sent a builder email until
// the builder's own job has worked their place out (server/outreach/sequencePlaces.js). Anybody who joins from now on says true.
// place_seen_at is when that job first saw them: it waits an hour from then, until no older worker can still be running.
exports.run = async db => {
  await db.query(`ALTER TABLE sequence_enrollments ADD COLUMN IF NOT EXISTS place_known BOOLEAN DEFAULT false`);
  await db.query(`ALTER TABLE sequence_enrollments ALTER COLUMN place_known SET DEFAULT true`);
  await db.query(`ALTER TABLE sequence_enrollments ADD COLUMN IF NOT EXISTS place_seen_at TIMESTAMPTZ`);
};
