// server/db/changes/2027-01-02-fix201.js · FIX-201. ONE PRESS OF SEND, KEPT, SO WHAT IS LEFT OF IT CAN BE FINISHED.
//
// One row a press (server/outreach/campaignSend.js): who it was for, who was left out and why, the words, and where it has got to.
// No link to campaigns: an email put in the Trash and brought back finds its list again. It goes with its organization.
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS campaign_sends (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    campaign_id TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'going',
    people JSONB NOT NULL,
    left_out JSONB NOT NULL,
    words JSONB NOT NULL,
    emails INT NOT NULL,
    moved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    asked_again INT NOT NULL DEFAULT 0,
    stopped_at TIMESTAMPTZ,
    stopped_why TEXT,
    task_id TEXT,
    ended_at TIMESTAMPTZ,
    ended_by TEXT,
    ended_by_name TEXT,
    created_by TEXT NOT NULL,
    created_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS campaign_sends_open ON campaign_sends (campaign_id) WHERE ended_at IS NULL`);
  await db.query(`CREATE INDEX IF NOT EXISTS campaign_sends_org ON campaign_sends (org_id)`);
  // When the email service was first asked for this row's email, and how many times: empty on a row from before this.
  await db.query(`ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS send_key_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS send_asks INT`);
};
