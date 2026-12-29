// server/db/changes/2026-12-28-fix109-columns.js · FIX-109. WHO ADDED A WEBHOOK ADDRESS, AND SINCE WHEN IT HASN'T ANSWERED.
//
//   webhook_endpoints.api_key_id     the API key that added the address (Zapier, or a developer), NULL when an admin did.
//                                    Revoking the key removes the address in the same transaction.
//   webhook_endpoints.failing_since  the first failed try since anything last got through. A day after it, the address pauses.
//   webhook_deliveries.event_key     what happened, once: "gift.created:<gift id>". One address hears it once, held by the
//                                    unique index in 2026-12-28-fix109-index.js. NULL on a resend by hand and on older rows.
//   webhook_deliveries.claimed_at    a pass is sending it now. No other pass takes it until this is two minutes old.
// Adds only.
"use strict";
exports.run = async db => {
  await db.query(`ALTER TABLE webhook_endpoints ADD COLUMN IF NOT EXISTS api_key_id TEXT`);
  await db.query(`ALTER TABLE webhook_endpoints ADD COLUMN IF NOT EXISTS failing_since TIMESTAMPTZ`);
  await db.query(`ALTER TABLE webhook_deliveries ADD COLUMN IF NOT EXISTS event_key TEXT`);
  await db.query(`ALTER TABLE webhook_deliveries ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ`);
};
