// server/core/thankable.js · FIX-285. WHAT A GIFT'S THANK-YOU TASK ASKS OF CORE (server/thanks/contactStep.js). It reads.
"use strict";

// Inside a transaction: these gifts stay as they are until it commits, so one being thanked or deleted at the same moment
// waits, or is waited for. In id order, as every door that takes more than one does.
const holdGifts = (query, orgId, ids) => query("SELECT id FROM gifts WHERE org_id=? AND id = ANY(?::text[]) ORDER BY id FOR SHARE", [orgId, ids]);

// The other side of it: a door that thanks many at once takes them all first, in the same order.
const thanking = (query, orgId, ids) => query("SELECT id FROM gifts WHERE org_id=? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE", [orgId, [].concat(ids || []).filter(Boolean).map(String)]);

// Of these gifts, the ones a Done answered "No thank-you needed" for, while that Done stands.
const declinedByDone = async (query, orgId, ids) => (await query(
  "SELECT DISTINCT row_id FROM write_effects WHERE org_id=? AND kind='thanks_declined' AND row_id = ANY(?::text[]) AND undone_at IS NULL", [orgId, ids])).map(r => r.row_id);

// Of these gifts, the ones whose own thank-you task she deleted, while it is still in the trash.
const taskDeleted = async (query, orgId, ids) => (await query(
  "SELECT DISTINCT row_data->>'thanks_gift_id' AS id FROM deleted_records WHERE org_id=? AND table_name='tasks' AND restored_at IS NULL AND row_data->>'thanks_gift_id' = ANY(?::text[])", [orgId, ids])).map(r => r.id);

// The person a thank-you is for, with their owner (`stepOwner`: the colleague the step was given to) and the org's zone, or null for anybody openGiftThread opens no step for:
// in the Trash, erased, deceased, do not contact, an organization, or sample data.
async function thankable(query, orgId, donorId, stepOwner = null) {
  const [d] = await query(
    `SELECT COALESCE(s.id, u.id) AS owner_id, CASE WHEN s.id IS NULL THEN d.assigned_to_name ELSE s.name END AS assigned_to_name, o.timezone
       FROM donors d JOIN orgs o ON o.id = d.org_id LEFT JOIN users u ON u.id = d.assigned_to AND u.org_id = d.org_id LEFT JOIN users s ON s.id = ? AND s.org_id = d.org_id
      WHERE d.id=? AND d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.is_sample IS NOT TRUE AND d.deceased IS NOT TRUE
        AND d.do_not_contact IS NOT TRUE AND (d.kind IS NULL OR d.kind = 'person')`, [stepOwner, donorId, orgId]);
  return d || null;
}
module.exports = { holdGifts, thanking, declinedByDone, taskDeleted, thankable };
