// server/billing/closeDone.js · BILL-1 item 2. A CLOSE LINK FOR AN ORG THAT ALREADY EXISTS, MARKED SIGNED.
// Called by the billing webhook and by scripts/ops/bill1-close-links.js. A second call changes nothing.
"use strict";
const { idOf } = require("./stripeDates");

async function markSigned({ run, billingCustomerColumn }, session, orgId) {
  const id = session && session.metadata && session.metadata.closeLinkId;
  if (!id || !orgId) return false;
  const customer = idOf(session.customer), sub = idOf(session.subscription);
  const r = await run(`UPDATE close_links SET status = 'completed', org_id = COALESCE(org_id, ?), stripe_customer_id = COALESCE(?, stripe_customer_id),
      stripe_subscription_id = COALESCE(?, stripe_subscription_id), completed_at = COALESCE(completed_at, NOW()) WHERE id = ? AND target_org_id = ? AND status = 'open'`, [orgId, customer, sub, id, orgId]);
  await run(`UPDATE orgs SET signed_at = COALESCE(signed_at, NOW()), close_link_id = ?, ${billingCustomerColumn()} = COALESCE(?, ${billingCustomerColumn()}) WHERE id = ?`, [id, customer, orgId]);
  return !!(r && r.changes);
}
module.exports = { markSigned };
