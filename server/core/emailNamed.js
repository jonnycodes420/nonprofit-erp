// server/core/emailNamed.js · FIX-212. PEOPLE KNOWN ONLY BY AN EMAIL, FOR A PRODUCT THAT MAY NOT QUERY CORE'S TABLES ITSELF.
//
//   living(query, orgId, ids)       who these people are, the ones still here, with both their addresses
//   byFileIds(query, orgId, ids)    who has one of these IDs from another system
//   nameThem / unnameThem           a later file's name on a record saved under its email, and an Undo's email back on it
"use strict";
const living = (query, orgId, ids) => (ids.length ? query(`SELECT id, name, is_client, LOWER(TRIM(email)) AS e1, LOWER(TRIM(email2)) AS e2 FROM donors
    WHERE org_id=? AND id = ANY(?::text[]) AND deleted_at IS NULL AND erased_at IS NULL`, [orgId, ids]) : []);
// Who has one of these IDs from another system, lower case: [{ id, v }]
const byFileIds = (query, orgId, ids) => query(`SELECT d.id, LOWER(x.v) AS v FROM donors d CROSS JOIN LATERAL (SELECT d.external_donor_id AS v UNION SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(d.external_donor_ids)='array' THEN d.external_donor_ids ELSE '[]'::jsonb END)) x
    WHERE d.org_id=? AND d.deleted_at IS NULL AND LOWER(x.v) = ANY(?::text[])`, [orgId, ids]);
const tagsOf = d => { try { const t = typeof d.tags === "string" ? JSON.parse(d.tags || "[]") : d.tags; return Array.isArray(t) ? t : []; } catch { return []; } };
// Only while the name is still the email this file read (`from`): one somebody typed meanwhile stays. -> was it written?
async function nameThem({ query }, orgId, id, { from, name, kind, without }) {
  const [now] = await query("SELECT tags FROM donors WHERE id=? AND org_id=? AND name=? FOR NO KEY UPDATE", [id, orgId, from]);
  if (now) await query("UPDATE donors SET name=?, kind=?, tags=?, updated_at=NOW() WHERE id=? AND org_id=? RETURNING id", [name, kind, JSON.stringify(tagsOf(now).filter(t => t !== without)), id, orgId]);
  return !!now;
}
// Only while the name is still the file's: one somebody typed since stays.
async function unnameThem(query, orgId, id, { now, name, kind, tag }) {
  const [d] = await query("SELECT tags FROM donors WHERE id=? AND org_id=? AND name=? FOR NO KEY UPDATE", [id, orgId, now]);
  if (d) await query("UPDATE donors SET name=?, kind=?, tags=?, updated_at=NOW() WHERE id=? AND org_id=? RETURNING id", [name, kind || null, JSON.stringify([...new Set([...tagsOf(d), tag])]), id, orgId]);
}
module.exports = { living, byFileIds, nameThem, unnameThem, tagsOf };
