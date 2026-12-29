// server/groups/groupReads.js · FIX-181. WHAT ANOTHER PRODUCT READS TO KNOW WHO A GROUP HAS NOW.
//
// Core's two reads for server/outreach/campaignPeople.js, on the caller's own connection (`q(sql, params)`), so an email's
// people, its group and its report are read as one moment.
"use strict";

// The people somebody put in a group by hand, in one order.
const byHand = async (q, orgId, groupId) =>
  (await q("SELECT donor_id FROM group_members WHERE org_id=? AND group_id=? ORDER BY donor_id", [orgId, groupId])).map(r => r.donor_id);
// The saved report a group keeps up with, or null. `hold` keeps it from changing until the caller has saved.
const reportNow = async (q, orgId, id, hold) =>
  (await q(`SELECT definition, shared, owner_id FROM saved_reports WHERE id=? AND org_id=?${hold ? " FOR SHARE" : ""}`, [id, orgId]))[0] || null;

module.exports = { byHand, reportNow };
