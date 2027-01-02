// server/billing/closeDone.js · BILL-1. THE ONE DOOR THE BILLING WEBHOOK USES INTO MONEY FOR A CLOSE LINK AND A RECEIPT.
//   markSigned          item 2: a close link for an org that already exists, marked signed (a second call changes
//                       nothing; scripts/ops/bill1-close-links.js calls it too)
//   onCheckoutCompleted, onCheckoutExpired   CLOSE-1: HubSpot hears about a link its deal asked for
//   letNobodyIn, markStray   FIX-214: a link for a new organization, finished by somebody who has an account
//   orgMadeBy, letGo    FIX-175: the organization a link already made, its row held; and an event that couldn't be saved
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

// FIX-214: a link for a new organization, finished by somebody who has an account. Its page's key signs nobody in; and when
// another plan runs there, the row says whose this subscription is, because nothing in Stripe does.
const letNobodyIn = (run, closeLinkId) => run("UPDATE close_links SET signin_key_hash = NULL WHERE id = ?", [closeLinkId]);
const markStray = (run, session, orgId) => run(`UPDATE close_links SET status = 'completed', target_org_id = ?, org_id = ?, stripe_customer_id = ?, stripe_subscription_id = ?, completed_at = NOW() WHERE id = ?`,
  [orgId, orgId, idOf(session.customer), idOf(session.subscription), session.metadata.closeLinkId]);

async function orgMadeBy(q, closeLinkId) {
  const [l] = await q("SELECT org_id FROM close_links WHERE id = ? FOR UPDATE", [closeLinkId]);
  return (l && l.org_id) || null;
}

// Stripe tells an event again when it is answered 500, and the kept id would have dropped it as a duplicate. Whatever
// refused the write may refuse this one too, so it is tried a few times.
async function letGo(run, eventId) {
  for (const wait of [0, 250, 1500]) {
    if (wait) await new Promise(r => setTimeout(r, wait));
    try { await run("DELETE FROM billing_webhook_events WHERE event_id = ?", [eventId]); return true; }
    catch (e) { console.error(`[billing] event ${eventId} was not let go:`, e.message); }
  }
  console.error(`[billing] CRITICAL: event ${eventId} wasn't saved and couldn't be let go. Send it again from Stripe after deleting its billing_webhook_events row.`);
  return false;
}
module.exports = { markSigned, letNobodyIn, markStray, orgMadeBy, letGo,
  onCheckoutCompleted: s => require("./hubspotClose").onCheckoutCompleted(s), onCheckoutExpired: s => require("./hubspotClose").onCheckoutExpired(s),
  sendReceipt: (deps, orgId, invoiceId) => require("./receipt").sendOnce(deps, orgId, invoiceId) };
