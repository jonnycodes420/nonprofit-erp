// server/db/changes/2026-12-28-fix132-columns.js · FIX-132. ONE CAMPAIGN, ONE EMAIL PER ADDRESS, KEPT BY THE DATABASE TOO.
//
// campaign_recipients.address_key is the address (emailKey, shared/numbers/onePerson.js) on the one row that carries a
// campaign's email to it: written before the provider is asked, and taken off again only when the email surely never
// left. The unique index in 2026-12-28-fix132-index.js lets one row a campaign have each address. NULL on a row for
// somebody who was left out, and on every row from before this build (the send reads those by their email).
//
// Who the email greeted, for the page that shows it as it was sent (server/outreach/whoIsGreeted.js):
//   greeted_donor_id   the other person of a couple it greeted, or NULL
//   greeted_spouse     whether the spouse typed on the record was named; NULL on a row from before this build
// Adds only.
"use strict";
exports.run = async db => {
  await db.query(`ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS address_key TEXT`);
  await db.query(`ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS greeted_donor_id TEXT`);
  await db.query(`ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS greeted_spouse BOOLEAN`);
};
