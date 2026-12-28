// server/pledges/matchPaid.js · FIX-112. The expected match this money pays: an open one on that company for the same
// cents, oldest due first, which is recordGift's own instalment rule (server/boot/helpers-1.js). A near amount is never
// guessed. Returns the pledge, or null.
"use strict";
async function payExpected({ query }, orgId, { giftId, companyId, cents }) {
  const [i] = await query(`UPDATE pledge_installments SET paid_gift_id=?, paid_at=NOW() WHERE paid_gift_id IS NULL AND org_id=? AND id = (
      SELECT i.id FROM pledge_installments i JOIN pledges p ON p.id=i.pledge_id AND p.org_id=i.org_id
       WHERE i.org_id=? AND p.donor_id=? AND p.is_match=TRUE AND p.status='open' AND i.paid_gift_id IS NULL AND ROUND(i.amount::numeric * 100)::bigint=?
       ORDER BY i.due_date ASC, i.seq ASC LIMIT 1) RETURNING pledge_id`, [giftId, orgId, orgId, companyId, cents]);
  return i ? i.pledge_id : null;
}

module.exports = { payExpected };
