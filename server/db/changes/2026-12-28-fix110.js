// server/db/changes/2026-12-28-fix110.js · FIX-110. WHICH API KEYS ZAPIER HAS USED.
//
// A gift another tool sent that looks like one already here is asked about on one card: Zapier's when Zapier sent anything
// with one of the organization's keys, else API keys'. This is the first time a key was used by it (requireApiKey stamps it).
exports.run = async db => {
  await db.query(`ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS zapier_at TIMESTAMPTZ`);
};
