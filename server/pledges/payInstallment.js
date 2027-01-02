// server/pledges/payInstallment.js · FIX-163. THE INSTALLMENT A GIFT PAYS, marked paid by it: the one she named, or the oldest unpaid
// one of exactly this amount on an open pledge. Moved from recordGift, so that a gift a restart stopped is finished by the same
// rule (server/core/pledgePaid.js). The pledge's own standing is worked out after it, by the caller.
"use strict";
async function pay({ query }, { orgId, donorId, giftId, cents, pledgeId = null, namedId = null, history = null }) {
  if (history && !namedId && !pledgeId) {   // FIX-269: a gift from the past pays only a pledge that was there
    const paid = await require("./openPledges").payOpen({ query }, { orgId, gifts: [{ giftId, donorId, cents, date: history.date, part: history.part || null }], today: history.today, which: history.which || "open", exceptImport: history.importId || null, putOnPledge: async () => {} });
    return paid.get(giftId) || null;
  }
  const [inst] = namedId
    ? await query(
      `SELECT i.id, i.pledge_id FROM pledge_installments i
         JOIN pledges p ON p.id = i.pledge_id AND p.org_id = i.org_id
        WHERE i.org_id=? AND p.donor_id=? AND i.id=? AND i.paid_gift_id IS NULL AND p.status='open'`,
      [orgId, donorId, String(namedId)])
    : await query(
      `SELECT i.id, i.pledge_id FROM pledge_installments i
         JOIN pledges p ON p.id = i.pledge_id AND p.org_id = i.org_id
        WHERE i.org_id=? AND p.donor_id=? AND i.paid_gift_id IS NULL
          AND p.status='open' AND round(i.amount::numeric * 100)::bigint = ?
          AND (?::text IS NULL OR p.id = ?)
        ORDER BY i.due_date ASC, i.seq ASC LIMIT 1`,
      // GIFTS-1: a payment made against one pledge is applied to that
      // pledge's oldest unpaid installment, never another pledge's.
      [orgId, donorId, cents, pledgeId, pledgeId]);
  if (!inst) return null;
  const upd = await query(
    `UPDATE pledge_installments SET paid_gift_id=?, paid_at=NOW()
      WHERE id=? AND org_id=? AND paid_gift_id IS NULL RETURNING id`, [giftId, inst.id, orgId]);
  if (!upd.length) return null;
  return { installmentId: inst.id, pledgeId: inst.pledge_id };
}

async function paidBy({ query }, orgId, giftId) {
  const [i] = await query("SELECT id, pledge_id FROM pledge_installments WHERE org_id=? AND paid_gift_id=? ORDER BY seq LIMIT 1", [orgId, giftId]);
  return i ? { installmentId: i.id, pledgeId: i.pledge_id } : null;
}

// Does this pledge still stand, and is it still this person's? One called off since, or moved to somebody else, isn't paid by the gift.
const stands = async ({ query }, orgId, pledgeId, donorId) => (await query(
  "SELECT 1 FROM pledges WHERE id=? AND org_id=? AND donor_id=? AND status IN ('open','fulfilled')", [pledgeId, orgId, donorId])).length > 0;

module.exports = { get rule() { return require("./openPledges"); }, relay: (...a) => require("../donors/pledgePayments").relay(...a), payOpen: (...a) => require("./openPledges").payOpen(...a), finished: (...a) => require("./openPledges").finished(...a), pay, paidBy, stands };
