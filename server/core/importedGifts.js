// server/core/importedGifts.js · IMPORT-15. The gifts of some people that imports brought in with no gift ID, for
// server/imports/giftTwins.js, which counts a new file's rows against them. Reading only.
// Two doors also read the ones still waiting to be written, in the same statement, so they get the words of the read and not its answer.
"use strict";
// Values: the organization, the people, this import
const OTHER_IMPORTS = `SELECT id, donor_id, amount::text AS amount, date::text AS date, type, payment_method, fund_id, campaign, campaign_id, import_id FROM gifts
      WHERE org_id=? AND donor_id = ANY(?::text[]) AND external_id IS NULL AND import_id IS NOT NULL AND import_id <> ? AND date IS NOT NULL`;
module.exports = { OTHER_IMPORTS };
