// server/db/changes/2026-12-31-fix322.js · FIX-322 item 6. DOES AN ADMIN APPROVE CAMPAIGN EMAILS FIRST?
//
// Off for every organization, the ones already here too: anybody on staff who sees everyone can press Send. An admin turns it
// on in Settings, Automatic email. Read in one place, server/outreach/campaignYes.js. An older build doesn't read it, and
// asks an admin every time, as it always did.
exports.run = async db => {
  await db.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS campaign_approval_first BOOLEAN NOT NULL DEFAULT false`);
};
