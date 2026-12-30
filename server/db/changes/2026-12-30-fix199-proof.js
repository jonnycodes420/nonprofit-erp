// server/db/changes/2026-12-30-fix199-proof.js · FIX-199. WHEN SOMEBODY LAST OPENED A FRESH LINK TO THEIR OWN PAGE.
//
// Your page stays open 30 days on a device, and a volunteer's shift email opens it too. Changing what a card is charged needs
// more: a one-use Your page link, spent within the last hour. Only spending one sets this (routes/supporter.js POST /enter).
// A session made before this, or from a volunteer's link, has none, and can look but not change.
exports.run = async db => {
  await db.query("ALTER TABLE supporter_sessions ADD COLUMN IF NOT EXISTS proved_at TIMESTAMPTZ");
};
