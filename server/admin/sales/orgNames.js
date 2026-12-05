// server/admin/sales/orgNames.js · ATLAS-17 item 1. The names in Steward's own sales list, for Atlas to recognise.
//
// Atlas (server/atlas/otherOrg.js) answers a question that names another organization for the signed-in org
// only. The brief matches names "against orgs the user can't see as well as the user's own sales orgs". The sales
// tables are read only under server/admin/sales/ (tenant-isolation SALES-1), so this is the one read: names and
// the Steward org each one became, nothing else, and never a row's figures or contacts.
"use strict";

async function salesOrgNames(query) {
  return query("SELECT id, name, steward_org_id FROM sales_orgs WHERE deleted_at IS NULL AND name IS NOT NULL").catch(() => []);
}

module.exports = { salesOrgNames };
