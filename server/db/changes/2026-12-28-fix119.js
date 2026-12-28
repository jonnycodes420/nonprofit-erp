// server/db/changes/2026-12-28-fix119.js · FIX-119. THE PHONES AND COMPUTERS A STAFF MEMBER'S ALERTS GO TO.
//
// One row a device, person and organization. `device_sealed` is the device's address and keys (shared/secretBox.js), which
// work like a password: never returned, logged or exported. `endpoint_hash` finds the same device again without opening it.
// `session_id` and `tied_at` say which sign-in it belongs to: a sign-out ends it (server/core/phone/devices.js).
// push_prefs: what she wants to hear about, on her own row for her home organization and on her membership for another.
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS push_devices (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    endpoint_hash TEXT NOT NULL,
    device_sealed TEXT NOT NULL,
    vapid_id TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'phone',
    session_id TEXT NOT NULL,
    tied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_used_at TIMESTAMPTZ,
    created_by TEXT NOT NULL,
    created_by_name TEXT,
    UNIQUE (endpoint_hash, org_id, user_id))`);
  await db.query(`CREATE INDEX IF NOT EXISTS idx_push_devices_org_user ON push_devices (org_id, user_id)`);
  await db.query(`CREATE INDEX IF NOT EXISTS idx_push_devices_session ON push_devices (session_id)`);
  await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS push_prefs JSONB`);
  await db.query(`ALTER TABLE org_memberships ADD COLUMN IF NOT EXISTS push_prefs JSONB`);
};
