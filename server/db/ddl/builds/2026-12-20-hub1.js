// server/db/ddl/builds/2026-12-20-hub1.js · HUB-1 item 3. THE PHOTO HOME OPENS ON, AS THE ORG CHOSE IT.
//
// Additive only, on part7's DDL session. A nullable column with no default rewrites no row.
//
//   orgs.home_photo   what "Change photo" on Home set: `media:<media_items.id>` (a photo in Brand and photos) or
//                     `landscape:<id>` (shared/landscapes.js). Null = Steward picks (server/org/brandUses.js heroPhoto).
//                     A reference, not an address, so a photo taken out of the library falls back instead of breaking.
"use strict";
async function run(pool) {
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS home_photo TEXT`);
}

module.exports = { run };
