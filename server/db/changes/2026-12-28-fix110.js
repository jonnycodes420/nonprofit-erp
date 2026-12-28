// server/db/changes/2026-12-28-fix110.js · FIX-110. WHAT ANOTHER TOOL SENT, AND WHICH KEYS ZAPIER HAS USED.
//
//   api_keys.zapier_at   the first time Zapier used the key (requireApiKey stamps it). A gift another tool sent that looks
//                        like one already here is asked about on one card: Zapier's if this is set on any key, else API keys'.
//   gifts.api_sent       the person, cents and day as the tool sent them. She may correct the gift; the same request again
//                        is still that gift, and only this can say so.
exports.run = async db => {
  await db.query(`ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS zapier_at TIMESTAMPTZ`);
  await db.query(`ALTER TABLE gifts ADD COLUMN IF NOT EXISTS api_sent JSONB`);
};
