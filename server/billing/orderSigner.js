// orderSigner.js — ONBOARD-6 item 7. Who signed an org's order, and the mobile number they gave (Money reads its own
// order_signatures). Read only. The newest signature wins; null when the org has signed no order.
"use strict";
async function latestSigner(query, orgId) {
  const [r] = await query(
    `SELECT signer_name, signer_email, signer_phone, signed_at FROM order_signatures WHERE org_id = ? ORDER BY signed_at DESC, id DESC LIMIT 1`, [orgId]);
  return r ? { name: r.signer_name, email: r.signer_email, phone: r.signer_phone || "", signedAt: r.signed_at } : null;
}
module.exports = { latestSigner };
