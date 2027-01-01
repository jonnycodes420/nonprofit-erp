// server/db/changes/2026-12-30-fix270.js · FIX-270. THE GIFT THAT PUT SOMEBODY IN AN EMAIL SEQUENCE.
//
// source_gift_id: written by enrollInSequences for a sequence a gift starts, so that undoing the gift takes them out
// (server/outreach/giftStarts.js). Empty for everybody already in one, and for one started any other way.
// Additive only; no saved row is written here. An older build never reads it.
exports.run = async db => {
  await db.query(`ALTER TABLE sequence_enrollments ADD COLUMN IF NOT EXISTS source_gift_id TEXT`);
  await db.query(`CREATE INDEX IF NOT EXISTS idx_sequence_enrollments_source_gift ON sequence_enrollments (org_id, source_gift_id) WHERE source_gift_id IS NOT NULL`);
};
