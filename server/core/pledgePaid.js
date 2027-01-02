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

// The refunds of a file onto the pledges their gifts paid, whenever those gifts came. -> the pledges, to be worked out again
const refundsToo = async ({ query }, orgId, refundIds) => (refundIds.length ? [...new Set((await query(
  `UPDATE gifts r SET pledge_id = g.pledge_id FROM gifts g WHERE r.org_id = ? AND r.id = ANY(?::text[]) AND g.id = r.refund_of AND g.org_id = r.org_id
      AND g.pledge_id IS NOT NULL AND r.pledge_id IS NULL RETURNING r.pledge_id`, [orgId, refundIds])).map(r => r.pledge_id))] : []);

// FIX-269: many saved gifts at once, each onto the open pledge it pays (server/pledges/openPledges.js)
const putMany = ({ run }, orgId, giftIds, pledgeIds) => (giftIds.length ? run(
  "UPDATE gifts g SET pledge_id=COALESCE(g.pledge_id, v.pledge), type=CASE WHEN g.type='cash' THEN 'pledge payment' ELSE g.type END FROM unnest(?::text[], ?::text[]) AS v(gift, pledge) WHERE g.id=v.gift AND g.org_id=?", [giftIds, pledgeIds, orgId]) : null);
const payOpen = (x, o) => it().payOpen(x, { ...o, putOnPledge: putMany });
const finished = (x, orgId, pledgeIds) => it().finished(x, orgId, pledgeIds);   // which of them are paid in full by it
const relay = (orgId, pledgeId) => it().relay(orgId, pledgeId);   // every payment a file put on a pledge, onto its parts, oldest due first
// What the import screens, the receipt and Undo ask of that rule: the preview's lines, what a row may pay, what an import paid.
const rule = () => it().rule;

// And what the rule asks of Core: the organization's time zone, the gift that paid a pledge last, an import's gifts on pledges.
const timezoneOf = async (query, orgId) => ((await query("SELECT timezone FROM orgs WHERE id=?", [orgId]))[0] || {}).timezone || "America/New_York";
const lastGiftOn = async (query, orgId, pledgeIds) => new Map((pledgeIds.length ? await query(
  "SELECT DISTINCT ON (pledge_id) pledge_id, id FROM gifts WHERE org_id=? AND pledge_id = ANY(?::text[]) ORDER BY pledge_id, date DESC NULLS LAST, id DESC", [orgId, pledgeIds]) : []).map(g => [g.pledge_id, g.id]));
async function importedPayments(query, orgId, importId) {
  const { PERSON_ID, PERSON_NAME } = require("../../shared/numbers/giftPerson"), { storedCentsOr0 } = require("../money/cents");
  const rows = await query(`SELECT g.id, g.pledge_id AS "pledgeId", g.amount, ${require("../../shared/numbers/refunds").NET_AMOUNT("g")} AS kept, LEFT(g.date::text, 10) AS date, ${PERSON_ID("d")} AS "donorId", ${PERSON_NAME("d")} AS name
      FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
     WHERE g.org_id = ? AND g.import_id = ? AND g.pledge_id IS NOT NULL AND ${require("../../shared/numbers/money").GIFT("g")} ORDER BY g.date, name, g.id`, [orgId, importId]);
  return rows.map(({ amount, kept, ...g }) => ({ ...g, cents: storedCentsOr0(amount), keptCents: storedCentsOr0(kept) }));
}

module.exports = { rule, timezoneOf, lastGiftOn, importedPayments, relay, payOpen, finished, register, payInstallment, paidBy, stands, putOnPledge, givenBack, refundsToo };
