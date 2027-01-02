// server/donors/keepMine.js · FIX-230. SOMEBODY'S OWN EDIT NEVER TAKES A PERSON AWAY FROM THEM.
//
// Staff who see only the people assigned to them also see a household's other
// members through its main person (server/auth/portfolio.js). So when they take a
// member nobody owns out, give the household another main person, or remove it,
// that member becomes theirs. Only where the owner is empty: a colleague's person
// stays the colleague's. Somebody who sees everyone changes no owner here.
"use strict";
const { queryTx, runTx } = require("../../db");
const P = require("../auth/portfolio");
const lineKey = (trashId, donorId) => `reassign:${trashId}:${donorId}`;

// { id, name } of the limited staff member asking, whose new people are their own; null for anybody else.
async function ownerOfNew(query, req) {
  if (!P.isScoped(req.user)) return null;
  const [u] = await query("SELECT name FROM users WHERE id = ?", [req.user.userId]);
  return { id: req.user.userId, name: (u && u.name) || req.user.email };
}

// What a delete's Undo needs to give a person back to nobody (FIX-232): who they waited for, and the moment they changed hands.
const WAS = "id, pending_assignee_invite_id AS invite, pending_assignee_name AS invite_name";

// Inside the edit's transaction, after its writes. `first` (the main person) is settled before the rest, who may be seen
// through them. Returns the ids that changed hands, for keptLines.
async function keepMine(client, req, owner, ids, first = null, { trashId = null } = {}) {
  if (!owner) return [];
  const rest = [...new Set((ids || []).filter(Boolean).map(String))].filter(id => id !== first), kept = [];
  const was = trashId ? await queryTx(client, `SELECT ${WAS} FROM donors WHERE org_id=? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE`, [req.user.orgId, [...new Set([...rest, ...(first ? [String(first)] : [])])]]) : [];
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
  if (trashId && kept.length) {
    const at = new Map((await queryTx(client, "SELECT id, assigned_at::text AS at FROM donors WHERE org_id=? AND id = ANY(?::text[])", [req.user.orgId, kept])).map(r => [r.id, r.at]));
    await runTx(client, "UPDATE deleted_records SET row_data = jsonb_set(row_data, '{__with,kept}', ?::jsonb) WHERE id=? AND org_id=?",
      [JSON.stringify(was.filter(w => at.has(w.id)).map(w => ({ ...w, to: owner.id, at: at.get(w.id) }))), trashId, req.user.orgId]);
  }
  return kept;
}

// Undo, by whoever presses it, in its transaction: each person the delete gave them goes back to nobody, unless somebody has
// assigned that person since, and the line that said so goes too. An invitation they waited for is theirs again while it is still open.
async function giveBack(client, orgId, trashId, kept) {
  for (const k of kept || []) {
    const back = await queryTx(client,
      `UPDATE donors SET assigned_to=NULL, assigned_to_name=NULL, assigned_by=NULL, assigned_by_name=NULL, assigned_at=NULL, updated_at=NOW(),
              pending_assignee_invite_id=i.id, pending_assignee_name=CASE WHEN i.id IS NULL THEN NULL ELSE ?::text END
         FROM (SELECT (SELECT v.id FROM invites v WHERE v.id=? AND v.org_id=? AND v.accepted_at IS NULL) AS id) i
        WHERE donors.id=? AND donors.org_id=? AND donors.erased_at IS NULL AND donors.assigned_to=? AND donors.assigned_at=?::timestamptz RETURNING donors.id`,
      [k.invite_name || null, k.invite || null, orgId, k.id, orgId, k.to, k.at]);
    if (back.length) await runTx(client, "DELETE FROM interactions WHERE org_id=? AND donor_id=? AND metadata->>'line_key' = ?", [orgId, k.id, lineKey(trashId, k.id)]);
  }
}

// The line the assign route writes, one for each person who changed hands.
async function keptLines(req, owner, ids, trashId = null) {
  for (const donorId of ids || [])
    await require("./timelineLine").timelineLine({ orgId: req.user.orgId, donorId, type: "other", note: `Reassigned from nobody to ${owner.name}`,
      actorId: owner.id, actorName: owner.name, key: trashId ? lineKey(trashId, donorId) : `reassign:${require("../shared/newId").newId("ra")}`, metadata: { via: "household", from: null, to: owner.id } });
}

module.exports = { ownerOfNew, keepMine, keptLines, giveBack };
