// server/billing/closeDone.js · BILL-1. THE ONE DOOR THE BILLING WEBHOOK USES INTO MONEY FOR A CLOSE LINK AND A RECEIPT.
//   markSigned          item 2: a close link for an org that already exists, marked signed (a second call changes
//                       nothing; scripts/ops/bill1-close-links.js calls it too)
//   onCheckoutCompleted, onCheckoutExpired   CLOSE-1: HubSpot hears about a link its deal asked for
//   sendReceipt         item 4: Steward's receipt for a paid invoice, off until the switch is on
"use strict";
const { idOf } = require("./stripeDates");
const ORG = require("../orgs/billingOrg");

async function markSigned({ run, billingCustomerColumn }, session, orgId) {
  const id = session && session.metadata && session.metadata.closeLinkId;
  if (!id || !orgId) return false;
  const customer = idOf(session.customer), sub = idOf(session.subscription);
  const r = await run(`UPDATE close_links SET status = 'completed', org_id = COALESCE(org_id, ?), stripe_customer_id = COALESCE(?, stripe_customer_id),
      stripe_subscription_id = COALESCE(?, stripe_subscription_id), completed_at = COALESCE(completed_at, NOW()) WHERE id = ? AND target_org_id = ? AND status = 'open'`, [orgId, customer, sub, id, orgId]);
  await ORG.markSignedBy(run, billingCustomerColumn(), orgId, id, customer);
  return !!(r && r.changes);
}
module.exports = { markSigned,
  onCheckoutCompleted: s => require("./hubspotClose").onCheckoutCompleted(s), onCheckoutExpired: s => require("./hubspotClose").onCheckoutExpired(s),
  sendReceipt: (deps, orgId, invoiceId) => require("./receipt").sendOnce(deps, orgId, invoiceId) };
