// server/db/changes/2026-12-29-fix134.js · FIX-134. WHO ASKED FOR AN EMAIL'S APPROVAL, WHEN AND WHY.
//
// Written as an email starts to wait (server/outreach/campaignYes.js, `asked`). `updated_at` moves with every save, so it
// can't say. Empty for one that was already waiting: nobody guesses who asked.
exports.run = async db => {
  await db.query(`ALTER TABLE campaigns
    ADD COLUMN IF NOT EXISTS approval_asked_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS approval_asked_by TEXT,
    ADD COLUMN IF NOT EXISTS approval_asked_by_name TEXT,
    ADD COLUMN IF NOT EXISTS approval_asked_why TEXT`);
};
