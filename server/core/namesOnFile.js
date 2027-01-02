// server/core/namesOnFile.js · FIX-277. THE NAMES ON FILE AN EMAIL CAN CARRY: the person's, the organization's, and its funds,
// campaigns and events ("Gala [Event]"). server/shared/emailLeft.js asks which words are a name. Outreach and Events list their own.
"use strict";
const FILE_NAMES = `SELECT 'person' AS kind, d.name, d.salutation AS other FROM donors d WHERE d.org_id = ? AND d.id = ?
  UNION ALL SELECT 'org', name, legal_name FROM orgs WHERE id = ?
  UNION ALL SELECT 'other', name, NULL FROM fin_funds WHERE org_id = ?`;
async function namesOnFile(query, orgId, donorId) {
  const [own, campaigns, events] = await Promise.all([query(FILE_NAMES, [orgId, donorId || "", orgId, orgId]),
    require("./campaignName").all(orgId), require("./eventName").all(orgId)]);
  return [...own, ...[...campaigns, ...events].map(r => ({ kind: "other", name: r.name }))];
}

module.exports = { namesOnFile };
