// server/db/changes/2026-12-28-fix160.js · FIX-160. THE TAGS STEWARD PUT ON SOMEBODY IN THE EMAIL TOOL, so it takes off only its own.
//
// One row per address and tag. `audience_id` is Mailchimp's audience, because tags there belong to one; '' for Constant
// Contact, where they belong to the whole account. `tag_key` is the tag in small letters: "friends" is "Friends" there.
// `state`: asked (the tool was asked, and hasn't said it is done), on (it is there), leaving (asked to take it off),
// refused (the tool said no, so it isn't there; asked again on every read).
//
// On the connection: `tag_jobs`, the Constant Contact jobs still going; `pressed_at`, when somebody last pressed Read now
// (nothing is added or tagged at night before the first press); `push_round`, who has gone and who hasn't when a read had
// to stop part of the way; `last_note`, what the card says about the last read; `reading_since`, one read at a time.
"use strict";
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS email_tool_tags (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    audience_id TEXT NOT NULL,
    email TEXT NOT NULL,
    contact_ref TEXT,
    tag TEXT NOT NULL,
    tag_key TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('asked','on','leaving','refused')),
    job_id TEXT,
    created_by TEXT NOT NULL,
    created_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (org_id, provider, audience_id, email, tag_key))`);
  await db.query(`ALTER TABLE email_marketing_connections
    ADD COLUMN IF NOT EXISTS tag_jobs JSONB,
    ADD COLUMN IF NOT EXISTS pressed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS push_round JSONB,
    ADD COLUMN IF NOT EXISTS last_note TEXT,
    ADD COLUMN IF NOT EXISTS reading_since TIMESTAMPTZ`);
};
