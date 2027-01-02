// server/core/importedGifts.js · IMPORT-15. The gifts of some people that imports brought in with no gift ID, for
// server/imports/giftTwins.js, which counts a new file's rows against them. Reading only.
// Two doors also read the ones still waiting to be written, in the same statement, so they get the words of the read and not its answer.
"use strict";
// Values: the organization, the people, this import
const OTHER_IMPORTS = `SELECT id, donor_id, amount::text AS amount, date::text AS date, type, payment_method, notes, fund_id, campaign, campaign_id, import_id FROM gifts
      WHERE org_id=? AND donor_id = ANY(?::text[]) AND external_id IS NULL AND import_id IS NOT NULL AND import_id <> ? AND date IS NOT NULL`;

// What gifts said before somebody here changed them: their fund and campaign, from the log. -> Map id -> [{ fund_id, campaign, campaign_id }]
async function beforeChanges(query, orgId, ids) {
  const was = new Map();
  if (ids.length) for (const w of await query(`SELECT entity_id AS id, before_fields->>'fund_id' AS fund_id, before_fields->>'campaign' AS campaign, before_fields->>'campaign_id' AS campaign_id FROM fin_audit_log
      WHERE org_id=? AND entity_type='gift' AND entity_id = ANY(?::text[]) AND COALESCE(before_fields->>'fund_id', before_fields->>'campaign', before_fields->>'campaign_id') IS NOT NULL`, [orgId, ids])) was.has(w.id) ? was.get(w.id).push(w) : was.set(w.id, [w]);
  return was;
}
module.exports = { OTHER_IMPORTS, beforeChanges };
