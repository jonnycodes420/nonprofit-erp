// server/onboard/booksLink.js · HONEST-11 item 3 (fleet: "QuickBooks setup step 7 is still marked done while no
// connection exists and its page offers Connect QuickBooks").
//
// Setup's QuickBooks step read "any books link is active" (a Xero link ticked it), while the step's own page read
// "a QuickBooks link is active" and so offered Connect QuickBooks under a step marked done. One rule now, read here
// by every onboarding surface that says QuickBooks: the step's done (guided.js), its page (setupData.js) and the
// first-session card and board signals (signals.js). A QuickBooks link is a bookkeeping_connections row for the
// vendor 'quickbooks' whose status is 'active'. Xero is its own link and never stands in for QuickBooks.
"use strict";

const WHERE = "vendor = 'quickbooks' AND status = 'active'";

// The org's QuickBooks link, or null: { realm_id, connected_by_name, created_at }.
async function quickbooksLink(query, orgId) {
  const rows = await query(`SELECT realm_id, connected_by_name, created_at FROM bookkeeping_connections
     WHERE org_id = ? AND ${WHERE} ORDER BY created_at LIMIT 1`, [orgId]);
  return rows[0] || null;
}

// Many orgs at once: [{ org_id, t }], t the first QuickBooks link's time.
function quickbooksLinksSql() {
  return `SELECT org_id, MIN(created_at) AS t FROM bookkeeping_connections WHERE org_id = ANY(?) AND ${WHERE} GROUP BY org_id`;
}

module.exports = { quickbooksLink, quickbooksLinksSql, WHERE };
