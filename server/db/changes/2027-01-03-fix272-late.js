// server/db/changes/2027-01-03-fix272-late.js · FIX-272. A GIFT CAME BACK DAYS LATER: up to when its journey and its place in an email
// sequence were away. An email that came due by then is a draft a person sends (server/outreach/dueWhileAway.js). Empty for everybody else.
exports.run = async db => {
  await db.query("ALTER TABLE cultivation_plans ADD COLUMN IF NOT EXISTS late_until TEXT");
  await db.query("ALTER TABLE sequence_enrollments ADD COLUMN IF NOT EXISTS late_until TIMESTAMPTZ");
};
