// server/donors/disputeLoss.js · FIX-207. A GIFT'S ROWS SAY WHAT THE BANK HOLDS FOR GOOD, NO MORE AND NO LESS.
//
// The gift stays. What a lost dispute took is a refund row named after it (shared/numbers/disputeRows.js), written by
// refundCore.js and taken back by refundTakeBack.js, as any refund is. settle() makes the row match the dispute as Stripe has it
// now, so a message told twice, late or out of order changes nothing. The caller holds the gift's lock and has read the dispute.
"use strict";
const { onFile } = require("./refundOnce");
const { writeRefund, settleReceipt, liveReceipt, usd } = require("./refundCore");
const { keyOf, REASON, held } = require("../../shared/numbers/disputeRows");
const { storedCentsOr0 } = require("../money/cents");
const { PERSON_NAME } = require("../../shared/numbers/giftPerson");
const CLOSED = new Set(["lost", "won", "warning_closed", "prevented"]);
const isOpen = d => !CLOSED.has(d.status);

const giftOf = async (query, orgId, id) => (await query(`SELECT g.*, ${PERSON_NAME("d")} AS donor_name FROM gifts g LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id WHERE g.id=? AND g.org_id=?`, [id, orgId]))[0];

// { gone } or { left, giftC, lost, returned, tookBack, thanks, receipt }: in cents, what of the gift still counts, what this dispute took of
// it, and what was put back just now.
async function settle(ctx, { orgId, giftId, dispute, day, who }) {
  const { query } = ctx, bank = held(dispute);
  let tookBack = 0, thanks = "", receipt = "";   // receipt: what a person has to do about it, when Steward couldn't
  for (let go = 1; go <= 6; go++) {
    const was = await onFile(query, orgId, giftId, { hold: true });
    if (was.gone) return { gone: true };
    const [row] = await query("SELECT id, amount, refund_of FROM gifts WHERE org_id=? AND external_id=?", [orgId, keyOf(dispute.id)]);
    if (row && row.refund_of !== giftId) throw new Error(`dispute ${dispute.id} is on another gift`);
    const onRow = row ? -storedCentsOr0(row.amount) : 0, want = Math.max(0, Math.min(bank.lost, was.left + onRow)), g = await giftOf(query, orgId, giftId);
    if (onRow === want) {
      // Told again after a stop between the row and its receipt: the receipt is made to say what is left now.
      if (row) await settleReceipt(ctx, { orgId, g, refundId: row.id, cents: want, full: was.left === 0, day, who, why: bankWords(want, day, who) });
      return { left: was.left, giftC: was.giftC, lost: want, returned: bank.returned, tookBack, thanks, receipt };
    }
    if (row) {
      const back = await require("./refundTakeBack").takeBack(ctx, { orgId, refundId: row.id, who, reason: want ? "the bank returned part of it" : "the bank returned it", why: `The bank returned money on ${day}. Voided by ${who.name}.` });
      if (back.gone) continue;
      tookBack += onRow;
      receipt = back.sent || back.receiptLeft ? back.words.trim() : "";
      // The receipt it brought back can be for more than is left: a refund made in Stripe's own page leaves the receipt as it is.
      if (!want && !back.sent && await liveReceipt(query, orgId, giftId)) {
        const rc = await settleReceipt(ctx, { orgId, g, cents: onRow, full: false, day, who, undone: true, why: `The gift is ${usd(was.left + onRow)} after refunds. Voided by ${who.name} on ${day}.` });
        receipt = rc.left ? rc.words : "";
      }
    } else {
      const w = await writeRefund(ctx, { orgId, g, cents: want, was, day, reason: REASON, who, externalId: keyOf(dispute.id), dispute: true });
      if (w.refundId) { thanks = w.thanksSaid; receipt = w.receiptSaid || receipt; tookBack = Math.max(0, tookBack - want); }
    }
  }
  throw new Error(`gift ${giftId} kept changing while dispute ${dispute.id} was written down`);
}
const bankWords = (cents, day, who) => `The donor's bank took back ${usd(cents)} on ${day} (dispute lost). Voided by ${who.name}.`;

// What the timeline says once it is settled.
function lineOf(s) { return said(s) + (s.receipt ? ` ${s.receipt}` : ""); }
function said(s) {
  const gift = usd(s.giftC), counts = s.left > 0 ? ` ${usd(s.left)} still counts.` : "";
  if (s.lost > 0) {
    const what = s.returned > 0 ? `the bank kept ${usd(s.lost)} of the ${gift} gift and returned ${usd(s.returned)}.${counts}`
      : s.lost === s.giftC ? `the bank took back the ${gift} gift.` : `the bank took back ${usd(s.lost)} of the ${gift} gift.${counts || " None of it is left."}`;
    return `Dispute lost: ${what}${s.thanks ? ` ${s.thanks}` : ""}`;
  }
  return s.tookBack > 0 ? `Dispute won: the bank returned ${usd(s.tookBack)}. ${usd(s.left)} of this gift counts again.`
    : `Dispute won: the bank decided for you. ${s.left === s.giftC ? `The ${gift} gift counts in full.` : `${usd(s.left)} of the ${gift} gift counts, as before.`}`;
}
module.exports = { settle, isOpen, lineOf, bankWords };
