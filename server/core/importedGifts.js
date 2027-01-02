// server/core/importedGifts.js · IMPORT-15. The gifts of some people that OTHER imports brought in with no gift ID, for
// server/imports/earlierTwins.js, which counts a new file's rows against them and the ones still waiting to be written.
// The words of the read, not its answer, so both are read in one statement. Values: the organization, the people, this import.
"use strict";
const OTHER_IMPORTS = `SELECT id, donor_id, amount::text AS amount, date::text AS date, type, import_id FROM gifts
      WHERE org_id=? AND donor_id = ANY(?::text[]) AND external_id IS NULL AND import_id IS NOT NULL AND import_id <> ? AND date IS NOT NULL`;
module.exports = { OTHER_IMPORTS };
