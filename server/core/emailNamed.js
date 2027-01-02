// server/core/emailNamed.js · FIX-212. PEOPLE KNOWN ONLY BY AN EMAIL, FOR A PRODUCT THAT MAY NOT QUERY CORE'S TABLES ITSELF.
//
//   living(query, orgId, ids)       who these people are, the ones still here, with both their addresses
//   nameThem / unnameThem           a later file's name on a record saved under its email, and an Undo's email back on it
"use strict";
const living = (query, orgId, ids) => (ids.length ? query(`SELECT id, name, is_client, LOWER(TRIM(email)) AS e1, LOWER(TRIM(email2)) AS e2 FROM donors
    WHERE org_id=? AND id = ANY(?::text[]) AND deleted_at IS NULL AND erased_at IS NULL`, [orgId, ids]) : []);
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
module.exports = { living, nameThem, unnameThem, tagsOf };
