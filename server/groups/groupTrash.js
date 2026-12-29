// server/groups/groupTrash.js · FIX-181. A DELETED GROUP'S PEOPLE GO WITH IT, AND UNDO BRINGS THEM BACK.
//
// The rows as they were, with who added each person and when. Somebody erased since stays out, and somebody whose record was
// merged into another since comes back as the record that was kept. For routes/removal.js (WITH.audiences).
"use strict";

const take = async (tx, ctx, row, orgId) => ({ members: await ctx.queryTx(tx, "SELECT * FROM group_members WHERE group_id=? AND org_id=?", [row.id, orgId]) });
async function give(tx, ctx, w, row, orgId) {
  if (!w || !Array.isArray(w.members) || !w.members.length) return;
  await ctx.runTx(tx, `WITH RECURSIVE was AS (SELECT * FROM jsonb_populate_recordset(NULL::group_members, ?::jsonb)),
      now_is AS (SELECT donor_id AS was_id, donor_id AS id, 0 AS n FROM was
                 UNION ALL SELECT i.was_id, m.kept_id, i.n + 1 FROM now_is i JOIN donor_merges m ON m.org_id = ? AND m.merged_id = i.id AND m.undone_at IS NULL WHERE i.n < 20)
    INSERT INTO group_members (org_id, group_id, donor_id, added_by, added_by_name, added_at)
    SELECT DISTINCT ON (d.id) was.org_id, was.group_id, d.id, was.added_by, was.added_by_name, was.added_at
      FROM was JOIN (SELECT DISTINCT ON (was_id) was_id, id FROM now_is ORDER BY was_id, n DESC) i ON i.was_id = was.donor_id
      JOIN donors d ON d.id = i.id AND d.org_id = ? AND d.erased_at IS NULL
     WHERE was.group_id = ? AND was.org_id = ? ORDER BY d.id, was.added_at
    ON CONFLICT (group_id, donor_id) DO NOTHING`, [JSON.stringify(w.members), orgId, orgId, row.id, orgId]);
}

module.exports = { take, give };
