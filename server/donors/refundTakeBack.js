// server/donors/refundTakeBack.js · UNDO-1 item 2, FIX-207 item 3. A REFUND ROW GOES, AND WHAT IT DID GOES WITH IT.
//
// Taken out of POST /refunds/:id/undo (refundUndo.js), which says what each step is for, so a dispute the bank gives back
// (disputeLoss.js) takes its row away by the same steps. The caller holds the gift's lock and has decided that it may go.
//   refundOf(query, orgId, id)   the refund with its gift, or null
//   takeBack(ctx, { orgId, refundId, who, reason, why })   → { gone: true }, or { donorName, words, sent, receiptLeft }: what became of the receipt, and whether one went to the
//     donor since, so that the receipts stay.
//     why: what a receipt voided for it says, when that isn't a person's Undo.
"use strict";
const { withTransaction, queryTx, runTx } = require("../db/query");
const WE = require("../effects/writeEffects");
const PAIRS = require("./refundPairs");
const TERM = require("../core/renewalBack");
const RF = require("../../shared/numbers/refunds");
const { PERSON_NAME } = require("../../shared/numbers/giftPerson");
const { liveReceipt, settleReceipt, usd, toC } = require("./refundCore");

async function refundOf(query, orgId, id) {
  const [r] = await query(
    `SELECT r.*, g.amount AS gift_amount, g.date AS gift_date, g.donor_id AS gift_donor_id, g.stripe_payment_id AS gift_stripe, g.pledge_id AS gift_pledge_id,
            ${PERSON_NAME("d")} AS donor_name, h.created_at AS recorded_at, h.undone_at AS header_undone
       FROM gifts r JOIN gifts g ON g.id = r.refund_of AND g.org_id = r.org_id
       LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
       LEFT JOIN write_effects h ON h.org_id = r.org_id AND h.parent_kind = 'refund' AND h.parent_id = r.id AND h.kind = 'write'
      WHERE r.id = ? AND r.org_id = ? AND r.refund_of IS NOT NULL`, [id, orgId]);
  return r || null;
}

const RECEIPT_KINDS = "kind IN ('receipt_voided','receipt_issued')";
async function takeBack(ctx, { orgId, refundId, who, reason, why = null }) {
  const { query, run, recalcPledgePayment, onPledgeSettled, recalcDonorSummary, issueGiftReceipt, orgToday, orgTz } = ctx;
  const r = await refundOf(query, orgId, refundId);
  if (!r) return { gone: true };
  const giftId = r.refund_of, cents = -toC(r.amount);
  // Did a receipt for this gift go to the donor after the refund? Then the receipts stay.
  const [sent] = await query(
    `SELECT receipt_number, sent_at FROM receipts WHERE org_id=? AND gift_id=? AND type='gift' AND sent_at IS NOT NULL AND sent_at > ?
      ORDER BY sent_at DESC LIMIT 1`, [orgId, giftId, r.recorded_at || r.created_at]);
  let words = "", gone = false, movedOn = false, left = false;
  await withTransaction(async client => {
    const db = WE.onClient(client, queryTx, runTx), parent = { parentKind: "refund", parentId: r.id };
    const leave = note => db.run(`UPDATE write_effects SET undone_at=NOW(), undone_by=?, undone_by_name=?, undo_reason=?
        WHERE org_id=? AND parent_kind='refund' AND parent_id=? AND ${RECEIPT_KINDS} AND undone_at IS NULL`, [who.id, who.name, note, orgId, r.id]);
    const [mb] = await db.query("SELECT after FROM write_effects WHERE org_id=? AND parent_kind='refund' AND parent_id=? AND kind='membership_back' AND undone_at IS NULL", [orgId, r.id]);
    if (mb) await TERM.turn(db, orgId, { kept: mb.after });   // FIX-272: the member's turn, before anybody is held
    // FIX-249: the person first, then the gift, as a merge does, and from here on whoever the held gift is from
    const held = (await require("./manyGifts").holdWithPeople(db.query, orgId, [giftId, r.id])).gifts, gift = held.find(g => g.id === giftId);
    if (!gift || held.length < 2) { gone = true; return; }
    if (gift.donor_id !== r.gift_donor_id) Object.assign(r, await refundOf(db.query, orgId, r.id));
    await require("../core/giftStarts").thanksToGiver(db, orgId, giftId);   // FIX-272: a merge was undone since the refund
    if (sent) {
      await leave(`kept: receipt #${sent.receipt_number} went to the donor`);
      // SAFE-4 item 5: the receipts stay, but the thank-you task the refund cancelled or noted comes back
      const back = await WE.reverse(db, orgId, parent, who, { reason, kinds: ["task_voided", "task_noted", "step_closed", "starts_stopped", "membership_back"] });
      words = ` Receipt #${sent.receipt_number} already went to ${r.donor_name || "the donor"}, so the receipts stay as they are: issue a corrected one from the gift.${[...back.map(x => x.goOn), WE.keptSentence(back.filter(x => x.newer))].filter(Boolean).map(w => ` ${w}`).join("")}`;
    } else {
      // Is the gift's live receipt still the one this refund left? If not, another refund has been at it since.
      const now = await liveReceipt(db.query, orgId, giftId);
      const did = await db.query(`SELECT kind, row_id FROM write_effects WHERE org_id=? AND parent_kind='refund' AND parent_id=? AND ${RECEIPT_KINDS} AND undone_at IS NULL`, [orgId, r.id]);
      movedOn = ((now && now.id) || null) !== ((did.find(x => x.kind === "receipt_issued") || {}).row_id || null);
      if (movedOn) await leave("kept: the receipt is made again for what is left");
      const back = await WE.reverse(db, orgId, parent, who, { reason });
      const restored = back.find(x => x.kind === "receipt_voided" && x.ok);
      if (restored) {
        const [rc] = await db.query("SELECT receipt_number FROM receipts WHERE id=? AND org_id=?", [restored.rowId, orgId]);
        words = rc ? ` Receipt #${rc.receipt_number} is live again.` : "";
      }
      for (const w of [...back.map(x => x.goOn), WE.keptSentence(back)]) if (w) words += " " + w;
    }
    await PAIRS.removeRefundRows(PAIRS.onClient(client), orgId, [{ id: r.id, amount: r.amount }]);
    await runTx(client, RF.REMARK_IN_FULL_SQL, [giftId, orgId]);
    // FIX-272: another refund of it, still standing, was the one that stopped what the gift started.
    const [other] = await db.query(`SELECT 1 FROM write_effects e JOIN gifts x ON x.org_id = e.org_id AND x.id = e.parent_id AND x.refund_of = ?
       WHERE e.org_id = ? AND e.parent_kind = 'refund' AND e.kind = 'starts_stopped' AND e.undone_at IS NULL AND (e.after->'plans' IS NOT NULL OR e.after->'enrollments' IS NOT NULL) LIMIT 1`, [giftId, orgId]);
    if (other) words += " What the gift started stays stopped until its other refund is undone too.";
    await require("./giftSignals").changed(orgId, "refund_undone", null, { id: giftId, donor_id: r.gift_donor_id, amount: r.gift_amount, date: r.gift_date }, who, { on: client });   // SIGNALS-1
    await WE.finish(db, orgId, "refund", r.id, who, reason);
  });
  if (gone) return { gone: true };
  if (movedOn) {
    const day = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
    const rc = await settleReceipt({ query, run, issueGiftReceipt }, { orgId, g: { id: giftId, donor_name: r.donor_name }, cents, full: false, day, reason, who, undone: true, why });
    left = !!rc.left;
    if (rc.words) words = ` ${rc.reissued ? `Receipt #${rc.reissued.number} for ${usd(rc.reissued.cents)} is ready.` : rc.words}` + words;
  }
  if (r.gift_pledge_id) {
    await recalcPledgePayment(r.gift_pledge_id, orgId).catch(() => {});
    await onPledgeSettled(orgId, r.gift_pledge_id, { waiting: true }).catch(e => console.error("[refund-undo] pledge settle:", e.message));   // FIX-270: finished again, so its waiting letter says so again
  }
  await recalcDonorSummary(r.gift_donor_id, orgId).catch(() => {});
  await require("../effects/afterChange").afterChange(orgId, [r.gift_donor_id], { door: "gift_form", recalc: false, starts: false })
    .catch(e => console.error("[refund-undo] after-change:", e.message));
  return { donorName: r.donor_name, words, sent: !!sent, receiptLeft: left };
}

module.exports = { refundOf, takeBack };
