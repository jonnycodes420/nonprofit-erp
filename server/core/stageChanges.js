// server/core/stageChanges.js · FIX-109. SOMEBODY'S STAGE, EACH TIME IT CHANGED, FOR ANOTHER TOOL TO READ.
//
// GET /api/v1/stage-changes, behind Zapier's Stage Changed. A change is written in one of two places and never both: a `moves` row
// (the pipeline, and Steward's own moves), which major gifts registers here from server/majorGifts/stageMoves.js, or the timeline
// line PATCH /donors/:id/stage writes, which holds the two stages in its metadata.
//
// NEVER ONE AN IMPORT MADE. A file writes no move, but the gifts in it can make Steward move somebody that night ("lapsed"), and a file
// of old gifts would set off a Zap for everyone in it. So an automatic move in the two days after a file brought that person or
// a gift of theirs is left out. Somebody in the Trash or erased is left out too.
"use strict";
let movesSql = null;
const register = f => { movesSql = f; };

async function list(query, orgId, { limit, offset }) {
  if (!movesSql) require("../boot/signalReaders");
  const upTo = limit + offset;   // each side is read newest first, only as far as the page needs
  const rows = await query(
    `SELECT x.id, x.donor_id, d.name, x.from_stage, x.to_stage, x.at FROM (
       (SELECT i.id, i.donor_id, i.metadata->'stageChange'->>'from' AS from_stage, i.metadata->'stageChange'->>'to' AS to_stage, i.created_at AS at
          FROM interactions i JOIN donors p ON p.id = i.donor_id AND p.org_id = i.org_id AND p.deleted_at IS NULL AND p.erased_at IS NULL
         WHERE i.org_id = ? AND i.type = 'stage_change' AND i.metadata->'stageChange' IS NOT NULL ORDER BY i.created_at DESC, i.id DESC LIMIT ?)
       UNION ALL
       (SELECT m.id, m.donor_id, m.from_stage, m.to_stage, m.at
          FROM ${movesSql()} m JOIN donors p ON p.id = m.donor_id AND p.org_id = m.org_id AND p.deleted_at IS NULL AND p.erased_at IS NULL
         WHERE m.org_id = ? AND NOT (m.automatic AND (
                 (p.created_import_id IS NOT NULL AND p.created_at BETWEEN m.at - INTERVAL '2 days' AND m.at)
                 OR EXISTS (SELECT 1 FROM gifts g WHERE g.donor_id = m.donor_id AND g.org_id = m.org_id AND g.import_id IS NOT NULL
                              AND g.created_at BETWEEN m.at - INTERVAL '2 days' AND m.at)))
         ORDER BY m.at DESC, m.id DESC LIMIT ?)) x
       JOIN donors d ON d.id = x.donor_id
      WHERE COALESCE(x.from_stage, '') <> COALESCE(x.to_stage, '')
      ORDER BY x.at DESC, x.id DESC LIMIT ? OFFSET ?`, [orgId, upTo, orgId, upTo, limit, offset]);
  return rows.map(r => ({ id: r.id, personId: r.donor_id, name: r.name, fromStage: r.from_stage || null, stage: r.to_stage, changedAt: r.at }));
}

module.exports = { register, list };
