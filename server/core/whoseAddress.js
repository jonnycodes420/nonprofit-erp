// server/core/whoseAddress.js · FIX-146. WHO IS AN EMAIL ADDRESS, WHEN SOMEBODY AT IT SAYS STOP?
//
// The unsubscribe link, an Undo and the count of people from before (scripts/ops/fix146-unsubscribed-then-moved.js) all ask here,
// so they can't answer differently. In one organization, never an erased person:
//   · everybody whose main email it is, in the Trash too;
//   · nobody on file has it as their main one: also whoever lists it second;
//   · and it is nobody's at all but somebody's before: whoever had it, from a merge that stands or their own history. An address
//     typed on the wrong person and corrected is its owner's, so it never reaches the other one while its owner is on file with it;
//   · each of them stands for the record they were merged into.
// `q(sql, params)` runs one statement with ? for each value; it is the caller's transaction, or a script's read-only session.
"use strict";
const low = v => String(v == null ? "" : v).trim().toLowerCase();
const EMAILS = r => `(VALUES (LOWER(TRIM(${r} ->> 'email'))), (LOWER(TRIM(${r} ->> 'email2')))) `;
// An address a merge gave the kept record, and its Undo took back, was the other person's.
const BORROWED = `EXISTS (SELECT 1 FROM donor_merges b WHERE b.org_id = p.org_id AND b.kept_id = p.donor_id AND b.undone_at IS NOT NULL
      AND a.e IN (SELECT v.e FROM ${EMAILS("b.merged_before")} AS v(e)) AND a.e NOT IN (SELECT COALESCE(v.e, '') FROM ${EMAILS("b.kept_before")} AS v(e)))`;

// Each id with the record at the end of the merges it went through, and every one on the way: Map id -> [ids], the last the one kept.
async function follow(q, orgId, ids) {
  const out = new Map(ids.map(id => [id, [id]]));
  if (ids.length) for (const r of await q(`WITH RECURSIVE t AS (SELECT u.id AS start, u.id AS at, 0 AS n FROM UNNEST(?::text[]) AS u(id)
      UNION ALL SELECT t.start, m.kept_id, t.n + 1 FROM t JOIN donor_merges m ON m.org_id = ? AND m.merged_id = t.at AND m.undone_at IS NULL WHERE t.n < 50)
    SELECT start, at FROM t WHERE n > 0 ORDER BY start, n`, [ids, orgId])) out.get(r.start).push(r.at);
  return out;
}

// Map address -> [the ids it is about], for every one of `emails` that is somebody's.
async function whose(q, orgId, emails) {
  const all = [...new Set(emails.map(low).filter(Boolean))], out = new Map();
  if (!all.length) return out;
  const add = (e, id) => { if (!out.has(e)) out.set(e, new Set()); out.get(e).add(id); };
  // Written as the two indexes are: idx_donors_lower_email (on file), donors_deleted_email (in the Trash, or merged away).
  const main = await q(`SELECT LOWER(TRIM(email)) AS e, id, true AS live, false AS merged FROM donors WHERE org_id = ? AND LOWER(email) = ANY(?::text[]) AND deleted_at IS NULL AND erased_at IS NULL
      UNION ALL SELECT LOWER(TRIM(t.email)), t.id, false, EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id = t.org_id AND m.merged_id = t.id AND m.undone_at IS NULL)
        FROM donors t WHERE t.org_id = ? AND LOWER(TRIM(t.email)) = ANY(?::text[]) AND t.deleted_at IS NOT NULL AND t.erased_at IS NULL`, [orgId, all, orgId, all]);
  for (const r of main) add(r.e, r.id);
  const live = new Set(main.filter(r => r.live).map(r => r.e)), owned = new Set(main.filter(r => r.live || r.merged).map(r => r.e));
  const free = all.filter(e => !live.has(e)), before = all.filter(e => !owned.has(e));
  if (free.length) for (const r of await q("SELECT LOWER(email2) AS e, id FROM donors WHERE org_id = ? AND LOWER(email2) = ANY(?::text[]) AND deleted_at IS NULL AND erased_at IS NULL", [orgId, free])) add(r.e, r.id);
  if (before.length) for (const r of await q(`SELECT a.e, m.kept_id AS id FROM donor_merges m CROSS JOIN LATERAL (SELECT e FROM ${EMAILS("m.kept_before")} AS k(e) UNION SELECT e FROM ${EMAILS("m.merged_before")} AS o(e)) a
       WHERE m.org_id = ? AND m.undone_at IS NULL AND a.e = ANY(?::text[])
      UNION SELECT a.e, p.donor_id FROM person_changes p CROSS JOIN LATERAL ${EMAILS("p.before")} AS a(e) JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id AND d.erased_at IS NULL
       WHERE p.org_id = ? AND (jsonb_exists(p.before, 'email') OR jsonb_exists(p.before, 'email2')) AND a.e = ANY(?::text[]) AND NOT ${BORROWED}`, [orgId, before, orgId, before])) add(r.e, r.id);
  const ends = await follow(q, orgId, [...new Set([...out.values()].flatMap(s => [...s]))]);
  return new Map([...out].map(([e, ids]) => [e, [...new Set([...ids].flatMap(id => ends.get(id)))]]));
}

// Every address these people have or had, and so did anybody merged into them.
async function everyAddress(q, orgId, ids) {
  return (await q(`WITH RECURSIVE t AS (SELECT UNNEST(?::text[]) AS id UNION SELECT m.merged_id FROM t JOIN donor_merges m ON m.org_id = ? AND m.kept_id = t.id AND m.undone_at IS NULL)
    SELECT DISTINCT a.e FROM t CROSS JOIN LATERAL (
        SELECT LOWER(TRIM(v.e)) AS e FROM donors d CROSS JOIN LATERAL (VALUES (d.email), (d.email2)) AS v(e) WHERE d.id = t.id AND d.org_id = ?
        UNION SELECT v.e FROM donor_merges m CROSS JOIN LATERAL ${EMAILS("m.kept_before")} AS v(e) WHERE m.org_id = ? AND m.kept_id = t.id AND m.undone_at IS NULL
        UNION SELECT v.e FROM person_changes p CROSS JOIN LATERAL ${EMAILS("p.before")} AS v(e) WHERE p.org_id = ? AND p.donor_id = t.id) a
     WHERE COALESCE(a.e, '') <> ''`, [ids, orgId, orgId, orgId, orgId])).map(r => r.e);
}

module.exports = { whose, follow, everyAddress };
