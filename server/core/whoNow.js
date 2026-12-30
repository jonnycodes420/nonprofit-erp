// server/core/whoNow.js · FIX-163. WHO SOMEBODY IS NOW: the record they were merged into, or nobody if that one is in the Trash.
//
//   whoNow(query, orgId, ids)              id → the id they are now, or null for one in the Trash
//   keptNow(query, orgId, ids)             these ids with each merged-away one swapped for the record that was kept (FIX-282), a merge of
//                                          a merge too, once each. Trash is not asked about: work about somebody in the Trash is still theirs.
//   wentSince(query, orgId, names, since)  of these names, the ones that went away after `since` with nobody of the name here:
//                                          the name in small letters → the id they are now, or null for one in the Trash
"use strict";

async function whoNow(query, orgId, ids) {
  if (!ids.length) return new Map();
  const rows = await query(`WITH RECURSIVE t(first, id, n) AS (SELECT x, x, 0 FROM unnest(?::text[]) x
      UNION ALL SELECT t.first, m.kept_id, t.n + 1 FROM t JOIN donor_merges m ON m.org_id = ? AND m.merged_id = t.id AND m.undone_at IS NULL WHERE t.n < 50)
    SELECT DISTINCT ON (t.first) t.first, CASE WHEN d.deleted_at IS NULL THEN d.id END AS id FROM t JOIN donors d ON d.id = t.id AND d.org_id = ? ORDER BY t.first, t.n DESC`, [ids, orgId, orgId]);
  return new Map(rows.map(r => [r.first, r.id]));
}

async function keptNow(query, orgId, ids) {
  if (!ids.length) return ids;
  const rows = await query(`WITH RECURSIVE t(first, id, n) AS (SELECT x, x, 0 FROM unnest(?::text[]) x
      UNION ALL SELECT t.first, m.kept_id, t.n + 1 FROM t JOIN donor_merges m ON m.org_id = ? AND m.merged_id = t.id AND m.undone_at IS NULL WHERE t.n < 50)
    SELECT DISTINCT ON (first) first, id FROM t WHERE n > 0 ORDER BY first, n DESC`, [ids, orgId]);
  if (!rows.length) return ids;
  const now = new Map(rows.map(r => [r.first, r.id]));
  return [...new Set(ids.map(id => now.get(id) || id))];
}

async function wentSince(query, orgId, names, since) {
  const want = [...new Set(names.map(n => String(n || "").trim().toLowerCase()).filter(Boolean))];
  if (!want.length) return new Map();
  const gone = (await query(`SELECT DISTINCT ON (LOWER(name)) LOWER(name) AS name, id, deleted_at IS NOT NULL AS went FROM donors
    WHERE org_id=? AND LOWER(name) = ANY(?::text[]) AND (deleted_at IS NULL OR deleted_at >= ?) ORDER BY LOWER(name), deleted_at DESC NULLS FIRST, id`, [orgId, want, since])).filter(r => r.went);
  const now = await whoNow(query, orgId, gone.map(r => r.id));
  return new Map(gone.map(r => [r.name, now.get(r.id) || null]));
}

module.exports = { whoNow, keptNow, wentSince };
