// server/db/changes/2026-12-28-fix118.js · FIX-118. WHEN SHE LAST OPENED THE BELL.
//
// The bell's number counts the notices newer than this (server/core/bell.js). It starts at the day this ships, so nobody
// comes in to 14 days of "new". A person in more than one organization has one on each membership (users is her home
// org's), so opening the bell in one never marks the other's as seen.
exports.run = async db => {
  await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS bell_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
  await db.query(`ALTER TABLE org_memberships ADD COLUMN IF NOT EXISTS bell_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
};
