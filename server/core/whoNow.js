// server/core/whoNow.js · FIX-163. WHO SOMEBODY IS NOW: the record they were merged into, or nobody if that one is in the Trash.
//
//   whoNow(query, orgId, ids)              id → the id they are now, or null for one in the Trash
//   placeNow(query, orgId, ids)            id → { id, trashed }: the same, and where they are; { gone: true } for one deleted for good or erased
//   wentSince(query, orgId, names, since)  of these names, the ones that went away after `since` with nobody of the name here:
//                                          the name in small letters → the id they are now, or null for one in the Trash
"use strict";

const TRAIL = `WITH RECURSIVE t(first, id, n) AS (SELECT x, x, 0 FROM unnest(?::text[]) x
      UNION ALL SELECT t.first, m.kept_id, t.n + 1 FROM t JOIN donor_merges m ON m.org_id = ? AND m.merged_id = t.id AND m.undone_at IS NULL WHERE t.n < 50)`;

async function whoNow(query, orgId, ids) {
  if (!ids.length) return new Map();
  const rows = await query(`${TRAIL}
    SELECT DISTINCT ON (t.first) t.first, CASE WHEN d.deleted_at IS NULL THEN d.id END AS id FROM t JOIN donors d ON d.id = t.id AND d.org_id = ? ORDER BY t.first, t.n DESC`, [ids, orgId, orgId]);
  return new Map(rows.map(r => [r.first, r.id]));
}

async function placeNow(query, orgId, ids) {
  if (!ids.length) return new Map();
  const rows = await query(`${TRAIL}
    SELECT DISTINCT ON (t.first) t.first, d.id, d.deleted_at IS NOT NULL AS trashed, d.erased_at IS NOT NULL AS erased FROM t LEFT JOIN donors d ON d.id = t.id AND d.org_id = ? ORDER BY t.first, t.n DESC`, [ids, orgId, orgId]);
  return new Map(rows.map(r => [r.first, !r.id || r.erased ? { gone: true } : { id: r.id, trashed: r.trashed }]));
}

async function wentSince(query, orgId, names, since) {
  const want = [...new Set(names.map(n => String(n || "").trim().toLowerCase()).filter(Boolean))];
  if (!want.length) return new Map();
  const gone = (await query(`SELECT DISTINCT ON (LOWER(name)) LOWER(name) AS name, id, deleted_at IS NOT NULL AS went FROM donors
    WHERE org_id=? AND LOWER(name) = ANY(?::text[]) AND (deleted_at IS NULL OR deleted_at >= ?) ORDER BY LOWER(name), deleted_at DESC NULLS FIRST, id`, [orgId, want, since])).filter(r => r.went);
  const now = await whoNow(query, orgId, gone.map(r => r.id));
  return new Map(gone.map(r => [r.name, now.get(r.id) || null]));
}

module.exports = { whoNow, placeNow, wentSince };
