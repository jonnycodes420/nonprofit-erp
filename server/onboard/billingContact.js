// server/onboard/billingContact.js · ORDER-5 item 2. WHERE STEWARD'S OWN BILLING MAIL GOES.
//
// The order form names a billing contact (blank means the signer). Her email, kept on the newest signed order
// (order_signatures.billing_email), is where renewal notices and receipts for Steward's own invoices go. An org
// with no signed order, or one signed before ORDER-5, falls back to its first admin, as before.
"use strict";
const { leftTheTeam } = require("../auth/access");

async function billingRecipient(query, orgId) {
  const [o] = await query(`SELECT billing_email FROM order_signatures WHERE org_id = ? AND billing_email IS NOT NULL ORDER BY signed_at DESC LIMIT 1`, [orgId]);
  if (o && !(await leftTheTeam(orgId, [o.billing_email])).size) return o.billing_email;   // FIX-318: on the team today, or never on it
  const [a] = await query(`SELECT email FROM users WHERE org_id = ? AND role = 'admin' AND deactivated_at IS NULL ORDER BY created_at ASC LIMIT 1`, [orgId]);
  return a ? a.email : null;
}

module.exports = { billingRecipient };
