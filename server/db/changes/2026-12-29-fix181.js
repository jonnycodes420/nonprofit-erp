// server/db/changes/2026-12-29-fix181.js · FIX-181. WHAT AN ADMIN'S YES TO AN EMAIL COVERED.
//
// One row an email: what its group said when an admin said yes to it (server/outreach/campaignPeople.js). Its own table, not a
// column: the campaign list reads whole rows, and a group can have thousands of people. It goes with its email, or its org.
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS campaign_yes_people (
    campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id) ON DELETE CASCADE,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    said JSONB NOT NULL,
    kept_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  await db.query(`CREATE INDEX IF NOT EXISTS campaign_yes_people_org ON campaign_yes_people (org_id)`);
};
