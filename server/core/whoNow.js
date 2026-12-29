// server/core/whoNow.js · FIX-163. WHO SOMEBODY IS NOW: the record they were merged into, or nobody if that one is in the Trash.
//
//   whoNow(query, orgId, ids)              id → the id they are now, or null for one in the Trash
//   wentSince(query, orgId, name, since)   undefined when nobody of this name went away after `since`, or somebody of it is here;
//                                          else the id they are now, or null
"use strict";

async function whoNow(query, orgId, ids) {
  if (!ids.length) return new Map();
  const rows = await query(`WITH RECURSIVE t(first, id, n) AS (SELECT x, x, 0 FROM unnest(?::text[]) x
      UNION ALL SELECT t.first, m.kept_id, t.n + 1 FROM t JOIN donor_merges m ON m.org_id = ? AND m.merged_id = t.id AND m.undone_at IS NULL WHERE t.n < 50)
    SELECT DISTINCT ON (t.first) t.first, CASE WHEN d.deleted_at IS NULL THEN d.id END AS id FROM t JOIN donors d ON d.id = t.id AND d.org_id = ? ORDER BY t.first, t.n DESC`, [ids, orgId, orgId]);
  return new Map(rows.map(r => [r.first, r.id]));
}

async function wentSince(query, orgId, name, since) {
  const [at] = await query(`SELECT id, deleted_at IS NOT NULL AS went FROM donors WHERE org_id=? AND LOWER(name)=LOWER(?) AND (deleted_at IS NULL OR deleted_at >= ?)
    ORDER BY deleted_at DESC NULLS FIRST, id LIMIT 1`, [orgId, name, since]);
  return at && at.went ? (await whoNow(query, orgId, [at.id])).get(at.id) || null : undefined;
}

module.exports = { whoNow, wentSince };
