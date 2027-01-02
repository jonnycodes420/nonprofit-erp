// server/core/campaignApproval.js · FIX-322. "An admin approves campaign emails first" is kept on the organization's own row
// (orgs.campaign_approval_first, an admin's choice; until one chooses, on only for those who
// were using approval when this came, campaign_approval_used), and is_super_admin on the person's. Core reads and writes both
// for Outreach. Who may say yes to a campaign is server/outreach/campaignYes.js's to answer, not this file's.
"use strict";
const NOW = "COALESCE(campaign_approval_first, EXISTS (SELECT 1 FROM campaign_approval_used u WHERE u.org_id = orgs.id))";
// No row is no answer, so it asks for an admin.
async function approvalFirst(query, orgId) {
  const [o] = await query(`SELECT ${NOW} AS approval_first FROM orgs WHERE id=?`, [orgId]);
  return !o || o.approval_first !== false;
}
// True when it changed something. POST /mail-types/campaign/approval, the only caller, words the audit row.
const setApprovalFirst = async (query, orgId, on) =>
  (await query(`UPDATE orgs SET campaign_approval_first = ? WHERE id = ? AND ${NOW} <> ? RETURNING id`, [on, orgId, on])).length > 0;
// One of the organization's own people, not Steward's staff. Nobody found is no.
async function theirOwn(query, userId) {
  const [u] = await query("SELECT is_super_admin FROM users WHERE id = ?", [userId]);
  return !!u && u.is_super_admin !== true;
}
module.exports = { approvalFirst, setApprovalFirst, theirOwn };
