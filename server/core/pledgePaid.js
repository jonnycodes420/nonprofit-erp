// server/core/pledgePaid.js · FIX-163. A GIFT AND THE PLEDGE IT PAYS.
//
// The gift is Core's; the pledges are the pledges product's (server/pledges/payInstallment.js registers here). recordGift
// (server/boot/helpers-1.js) and what finishes a gift a restart stopped (server/money/finishGift.js) both ask this.
//
//   payInstallment(x, { orgId, donorId, giftId, cents, pledgeId, namedId }) → { installmentId, pledgeId } or null
//   paidBy(x, orgId, giftId)            the installment this gift already pays, in the same shape, or null
//   stands(x, orgId, id, donorId)       is that pledge still open or paid, and still that person's
//   putOnPledge(x, orgId, giftId, id)   the gift says which pledge it paid
//   givenBack(x, orgId, giftId, id)     and so does what was given back of it, when that was before the gift said so: money given
//                                       back pays nothing. Answers how many rows it changed.
"use strict";
let P = null;
const register = f => { P = f; };
const it = () => { if (!P) require("../boot/signalReaders"); return P; };

async function payInstallment(x, o) {
  const paid = await it().pay(x, o);
  if (paid) await putOnPledge(x, o.orgId, o.giftId, paid.pledgeId);
  return paid;
}
const paidBy = (x, orgId, giftId) => it().paidBy(x, orgId, giftId);
const stands = (x, orgId, pledgeId, donorId) => it().stands(x, orgId, pledgeId, donorId);
const putOnPledge = ({ run }, orgId, giftId, pledgeId) => run(
  "UPDATE gifts SET pledge_id=COALESCE(pledge_id,?), type=CASE WHEN type='cash' THEN 'pledge payment' ELSE type END WHERE id=? AND org_id=?", [pledgeId, giftId, orgId]);
const givenBack = async ({ query }, orgId, giftId, pledgeId) => (await query(
  "UPDATE gifts SET pledge_id=? WHERE org_id=? AND refund_of=? AND pledge_id IS NULL RETURNING id", [pledgeId, orgId, giftId])).length;

module.exports = { register, payInstallment, paidBy, stands, putOnPledge, givenBack };
