// server/memberships/held.js · FIX-255. Which of these people hold a membership a gift could renew. One read for a whole bank slip.
"use strict";
async function membersAmong(query, orgId, ids) {
  const rows = await query("SELECT DISTINCT donor_id FROM memberships WHERE org_id=? AND donor_id = ANY(?::text[]) AND status IN ('active','grace')", [orgId, ids]);
  return new Set(rows.map(r => r.donor_id));
}
module.exports = { membersAmong };
