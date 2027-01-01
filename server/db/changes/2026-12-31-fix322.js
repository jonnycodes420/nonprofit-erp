// server/db/changes/2026-12-31-fix322.js · FIX-322 item 6. DOES AN ADMIN APPROVE CAMPAIGN EMAILS FIRST?
//
// orgs.campaign_approval_first is an admin's own choice, in Settings, Automatic email. Empty until one chooses. Until then it
// is on for an organization that was using approval the day this ran, and off for every other.
//
// campaign_approval_used is that list, taken once, here. Nothing adds to it: no row somebody saved is changed, and an admin's
// choice always wins over it, so one who turns approval off never finds it back on. "Using it": an email waits for a yes now,
// or somebody approved an email that another person asked about. An admin who sent or scheduled their own isn't. Who asked is
// kept since FIX-134; before that, it is who made the email. Read in one place, server/core/campaignApproval.js. An older
// build reads neither, and asks an admin every time, as it always did.
exports.run = async db => {
  await db.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS campaign_approval_first BOOLEAN`);
  await db.query(`CREATE TABLE IF NOT EXISTS campaign_approval_used AS
    SELECT o.id AS org_id FROM orgs o WHERE EXISTS (SELECT 1 FROM campaigns c WHERE c.org_id = o.id AND (c.status = 'awaiting_approval'
      OR (c.approved_at IS NOT NULL AND c.approved_by IS DISTINCT FROM COALESCE(c.approval_asked_by, c.created_by))))`);
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS campaign_approval_used_org ON campaign_approval_used (org_id)`);
};
