// server/donors/keepMine.js · FIX-230. SOMEBODY'S OWN EDIT NEVER TAKES A PERSON AWAY FROM THEM.
//
// Staff who see only the people assigned to them also see a household's other
// members through its main person (server/auth/portfolio.js). So when they take a
// member nobody owns out, give the household another main person, or remove it,
// that member becomes theirs. Only where the owner is empty: a colleague's person
// stays the colleague's. Somebody who sees everyone changes no owner here.
"use strict";
const { queryTx } = require("../../db");
const P = require("../auth/portfolio");

// { id, name } of the limited staff member asking, whose new people are their own; null for anybody else.
async function ownerOfNew(query, req) {
  if (!P.isScoped(req.user)) return null;
  const [u] = await query("SELECT name FROM users WHERE id = ?", [req.user.userId]);
  return { id: req.user.userId, name: (u && u.name) || req.user.email };
}

// Inside the edit's transaction, after its writes. `first` (the main person) is settled before the rest, who may be seen
// through them. Returns the ids that changed hands, for keptLines.
async function keepMine(client, req, owner, ids, first = null) {
  if (!owner) return [];
  const rest = [...new Set((ids || []).filter(Boolean).map(String))].filter(id => id !== first), kept = [];
  for (const set of [first ? [String(first)] : [], rest]) {
    if (!set.length) continue;
    const vis = P.visiblePeople(req.user, req.user.orgId);
    const rows = await queryTx(client,
      `UPDATE donors SET assigned_to=?, assigned_to_name=?, assigned_by=?, assigned_by_name=?, assigned_at=NOW(),
              pending_assignee_invite_id=NULL, pending_assignee_name=NULL, updated_at=NOW()
        WHERE org_id=? AND id = ANY(?::text[]) AND deleted_at IS NULL AND COALESCE(assigned_to, '') = '' AND ${vis.sql("donors")} IS NOT TRUE RETURNING id`,
      [owner.id, owner.name, owner.id, owner.name, req.user.orgId, set, ...vis.args]);
    kept.push(...rows.map(r => r.id));
  }
  return kept;
}

// The line the assign route writes, one for each person who changed hands.
async function keptLines(req, owner, ids) {
  for (const donorId of ids || [])
    await require("./timelineLine").timelineLine({ orgId: req.user.orgId, donorId, type: "other", note: `Reassigned from nobody to ${owner.name}`,
      actorId: owner.id, actorName: owner.name, key: `reassign:${require("../shared/newId").newId("ra")}`, metadata: { via: "household", from: null, to: owner.id } });
}

module.exports = { ownerOfNew, keepMine, keptLines };
