// server/groups/groupReads.js · FIX-181. WHAT ANOTHER PRODUCT READS TO KNOW WHO A GROUP HAS NOW.
//
// Core's reads for server/outreach/campaignPeople.js, on the caller's own connection (`q(sql, params)`), so an email's
// people, its group and its report are read as one moment.
"use strict";

// The people somebody put in a group by hand, in one order: the ones the group counts and mails (memberSql in groups.js),
// so nobody in the Trash, erased or archived.
const byHand = async (q, orgId, groupId) =>
  (await q(`SELECT gm.donor_id FROM group_members gm JOIN donors gd ON gd.id = gm.donor_id AND gd.org_id = gm.org_id
             WHERE gm.org_id=? AND gm.group_id=? AND gd.deleted_at IS NULL AND gd.erased_at IS NULL AND gd.archived_at IS NULL ORDER BY gm.donor_id`, [orgId, groupId])).map(r => r.donor_id);
// Of these people, the ones a campaign can reach at all, by the same rule. `ids` is a list, as an email picked one by one holds it.
const stillHere = async (q, orgId, ids) =>
  (await q("SELECT id FROM donors WHERE org_id=? AND id = ANY(?::text[]) AND deleted_at IS NULL AND erased_at IS NULL AND archived_at IS NULL ORDER BY id", [orgId, ids])).map(r => r.id);
// The saved report a group keeps up with, or null. `hold` keeps it from changing until the caller has saved.
const reportNow = async (q, orgId, id, hold) =>
  (await q(`SELECT definition, shared, owner_id FROM saved_reports WHERE id=? AND org_id=?${hold ? " FOR SHARE" : ""}`, [id, orgId]))[0] || null;

module.exports = { byHand, stillHere, reportNow };
