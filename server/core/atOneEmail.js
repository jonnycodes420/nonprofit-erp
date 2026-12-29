// server/core/atOneEmail.js · FIX-152. WHAT AN IMPORT ASKS ABOUT THE PEOPLE AT ONE EMAIL (server/imports/sameEmail.js).
//
// The people, the gifts and the merges are Core's. The pledges are Money's, so server/pledges/heldByKey.js registers here.
"use strict";
let pledged = null;
const register = f => { pledged = f; };

// a name a merge folded into a record is one of its names: she said they are one person
async function foldedNames(query, orgId, ids) {
  const out = new Map();
  if (ids.length) for (const r of await query(`WITH RECURSIVE m AS (
        SELECT kept_id AS id, merged_id, merged_name FROM donor_merges WHERE org_id=? AND undone_at IS NULL AND kept_id = ANY(?)
        UNION SELECT m.id, x.merged_id, x.merged_name FROM donor_merges x JOIN m ON x.kept_id = m.merged_id WHERE x.org_id=? AND x.undone_at IS NULL)
      SELECT id, merged_name FROM m WHERE merged_name IS NOT NULL`, [orgId, ids, orgId])) out.set(r.id, [...(out.get(r.id) || []), r.merged_name]);
  return out;
}
// Everybody here at any of these emails, oldest first, with what nameOf (asWritten.js) reads
const peopleAt = (query, orgId, emails) => (emails.length ? query(`SELECT id, name, salutation, middle_name, suffix, file_name_as_written, email FROM donors
    WHERE org_id=? AND deleted_at IS NULL AND staged_import_id IS NULL AND LOWER(TRIM(email)) = ANY(?::text[]) ORDER BY created_at ASC NULLS LAST, id`, [orgId, emails]) : []);
// The gifts Steward already has under a file row's key or gift ID, and whose they are. cents is text.
const giftsHeld = (query, orgId, keys, ids) => (keys.length ? query(`SELECT g.idempotency_key AS k, g.external_id AS ext, g.donor_id, ROUND(g.amount*100)::bigint::text AS cents, LEFT(g.date::text, 10) AS day
     FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
    WHERE g.org_id=? AND d.deleted_at IS NULL AND (g.idempotency_key = ANY(?::text[]) OR (g.external_id = ANY(?::text[]) AND g.refund_of IS NULL))`, [orgId, keys, ids]) : []);
// The same for pledges, by key: [{ k, donor_id }]. The people may be in the trash; the caller knows who is still here.
async function pledgesHeld(query, orgId, keys) {
  if (!keys.length) return [];
  if (!pledged) require("../boot/signalReaders");
  return pledged(query, orgId, keys);
}

module.exports = { register, peopleAt, foldedNames, giftsHeld, pledgesHeld };
