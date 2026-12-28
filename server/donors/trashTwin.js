// server/donors/trashTwin.js · FIX-93. "SOMEONE WITH THIS EMAIL IS IN TRASH."
//
// Money that arrives online never brings a person back from the Trash (server/core/onlinePerson.js): it lands on a new
// person. So the new person's page and Home ask her: bring the one in the Trash back, and merge? It is asked only of
// somebody Stripe's own door made after the other one went to the Trash, whose email is exactly the same, and never of an
// erased person (IN_TRASH leaves them out). Yes opens the Merge screen, and only its Merge brings anybody back (FIX-137,
// server/dataHealth/mergeFromTrash.js, which asks this file who may be compared from the Trash). "Leave them in Trash" is Data health's own "not the same person" answer
// (POST /data-health/pairs/dismiss), so either page's answer settles both. A read: nothing here writes.
"use strict";
const { query } = require("../../db");
const { IN_TRASH } = require("../../shared/numbers/trash");
const SENTENCE = "Someone with this email is in Trash. Bring them back and merge?";

async function trashTwins(q, orgId, donorId = null) {
  const rows = await q(
    `SELECT DISTINCT ON (d.id) d.id, d.name, t.id AS trashed_id FROM donors t
       JOIN donors d ON d.org_id = t.org_id AND LOWER(TRIM(d.email)) = LOWER(TRIM(t.email)) AND d.created_at > t.deleted_at
            AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.created_by = 'system:stripe-webhook'
      WHERE t.org_id = ? AND ${IN_TRASH("t")} AND TRIM(COALESCE(t.email, '')) <> ''${donorId ? " AND d.id = ?" : ""}
        AND NOT EXISTS (SELECT 1 FROM data_health_dismissals x WHERE x.org_id = t.org_id AND x.kind = 'pair'
                          AND x.key IN (t.id || '|' || d.id, d.id || '|' || t.id))
      ORDER BY d.id, t.deleted_at DESC, t.id LIMIT 50`, donorId ? [orgId, donorId] : [orgId]);
  return rows.map(r => ({ donorId: r.id, name: r.name, trashedId: r.trashed_id, sentence: SENTENCE }));
}
const twinOf = async (orgId, donorId) => (await trashTwins(query, orgId, donorId))[0] || null;

require("../core/homeFacts").register({ name: "trashTwins", read: async (q, orgId) => ({ rows: await trashTwins(q, orgId) }) });

module.exports = { trashTwins, twinOf, SENTENCE };
