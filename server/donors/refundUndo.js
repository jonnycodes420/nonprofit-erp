// server/donors/refundUndo.js · UNDO-1 item 2. A REFUND CAN BE TAKEN BACK.
//
// "A refund still cannot be undone anywhere." (fleet, 22 Nov)
//
// Recording a refund (refunds.js) writes a linked negative row through
// recordGift, voids the gift's receipt and reissues one for what remains. Each
// of those is now recorded (write_effects): a header line in Recent changes
// ("Refunded $100 of Renee Castillo's $100 gift. Reason: …") whose Undo is
// POST /refunds/:id/undo, and one effect per receipt it voided or issued.
//
// Undo refund, within 30 days, with the reason she gives:
//   · the refund row goes (refundPairs.removeRefundRows: its ledger line,
//     timeline line and draft with it), and the gift's "refunded in full" mark
//     is read again from what remains;
//   · the receipt comes back as it was: the reissued one is voided and the
//     voided one is live again, UNLESS a receipt for this gift went to the
//     donor since the refund. Then both stay as they are and the answer says
//     so: the donor holds that receipt, and a corrected one is issued by hand.
//   · when another refund of the gift came after it, the receipt has moved on: putting the old one back would leave two, or
//     one for the wrong amount. Then one is made for what is left now, as recording a refund does (FIX-207 item 5).
//   · a card refund made in Stripe is never offered: that money went back to
//     the card, and Steward can't take it back from here.
//   · the audit row is one sentence with her reason (req.audit.summary).
"use strict";

const express = require("express");
const WE = require("../effects/writeEffects");
const STARTS = require("../core/giftStarts"), TERM = require("../core/renewalBack");
const PAIRS = require("./refundPairs");
const RF = require("../../shared/numbers/refunds");
const UNDO_STATE = require("../../shared/numbers/refundUndoState");

const routers = { r1: express.Router() };
const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const toC = v => Math.round((Number(v) || 0) * 100);

// Called by POST /gifts/:id/refund once the refund row and its receipt work are written.
async function recordRefund(ctx, { orgId, g, refundId, cents, reason, who, voided, reissued, usd: money }) {
  if (!refundId) return;
  const db = { query: ctx.query, run: ctx.run };
  const parent = { orgId, kind: "refund", id: refundId, donorId: g.donor_id, who };
  await WE.begin(db, { ...parent,
    sentence: `Refunded ${money(cents)} of ${g.donor_name || "a donor"}'s ${money(toC(g.amount))} gift. Reason: ${reason}`,
    undo: g.stripe_payment_id ? null : { label: "Undo refund", ask: "reason", path: `/refunds/${encodeURIComponent(refundId)}/undo` } });
  if (voided) await WE.record(db, parent, { kind: "receipt_voided", table: "receipts", rowId: voided.id, before: { voided_at: null, void_reason: null } });
  if (reissued) await WE.record(db, parent, { kind: "receipt_issued", table: "receipts", rowId: reissued.id, before: null });
}

// FIX-272: what the refund stopped goes on, and the membership it gave back or canceled is as it was before the refund.
WE.takeBack({
  starts_stopped: async (db, e) => {
    for (const id of (e.after && e.after.lines) || []) await db.run("DELETE FROM interactions WHERE id = ? AND org_id = ?", [id, e.org_id]);
    const b = await STARTS.putBack(db, e.org_id, e.after);
    return { ok: !b.keptThreads, newer: b.keptThreads > 0, why: "a newer next step is already open", goOn: STARTS.goOnWords(b) };
  },
  membership_back: async (db, e, who) => ({ ok: true, goOn: (await TERM.forward(db, e.org_id, e.after, who)).words }),
});

function mount(ctx) {
  const { query, run, requireAuth, checkWriteAccess, wrap, actor, recalcPledgePayment, onPledgeSettled, recalcDonorSummary, issueGiftReceipt, orgToday, orgTz,
    withAdvisoryLock, withTransaction, queryTx, runTx } = ctx;
  const app = routers.r1;

  // The refund with its gift, and whether its Undo has been used.
  async function refundOf(orgId, id, q = query) {
    const [r] = await q(
      `SELECT r.*, g.amount AS gift_amount, g.date AS gift_date, g.donor_id AS gift_donor_id, g.stripe_payment_id AS gift_stripe, g.pledge_id AS gift_pledge_id,
              ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, h.created_at AS recorded_at, h.undone_at AS header_undone
         FROM gifts r JOIN gifts g ON g.id = r.refund_of AND g.org_id = r.org_id
         LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
         LEFT JOIN write_effects h ON h.org_id = r.org_id AND h.parent_kind = 'refund' AND h.parent_id = r.id AND h.kind = 'write'
        WHERE r.id = ? AND r.org_id = ? AND r.refund_of IS NOT NULL`, [id, orgId]);
    return r || null;
  }
  // MONEY-2 item 7: the one rule (shared/numbers/refundUndoState.js), also what the profile's row shows.
  function refusal(r) {
    if (!r) return { status: 404, body: { error: "not_found", sentence: "That refund is no longer on file." } };
    const st = UNDO_STATE.refundUndoState({ stripe: !!r.gift_stripe, day: r.date, at: r.recorded_at || r.created_at });
    return st.open ? null : { status: 409, body: { error: st.reason, sentence: st.words } };
  }

  app.post("/refunds/:id/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, who = actor(req);
    const reason = String((req.body && req.body.reason) || "").trim().slice(0, 300);
    const r0 = await refundOf(orgId, req.params.id);
    const no = refusal(r0);
    if (no) return res.status(no.status).json(no.body);
    if (!reason) return res.status(400).json({ error: "reason_required", sentence: "Say why the refund is being undone." });
    const giftId = r0.refund_of;
    const out = await withAdvisoryLock(`gift:${giftId}`, async () => {
      const r = await refundOf(orgId, req.params.id);   // read again under the lock: a second click finds it gone
      if (!r) return { status: 404, body: { error: "not_found", sentence: "That refund was already undone." } };
      const cents = -toC(r.amount);
      // Did a receipt for this gift go to the donor after the refund? Then the receipts stay.
      const [sent] = await query(
        `SELECT receipt_number, sent_at FROM receipts WHERE org_id=? AND gift_id=? AND type='gift' AND sent_at IS NOT NULL AND sent_at > ?
          ORDER BY sent_at DESC LIMIT 1`, [orgId, giftId, r.recorded_at || r.created_at]);
      let receiptWords = "", gone = false, movedOn = false;
      await withTransaction(async client => {
        const db = WE.onClient(client, queryTx, runTx);
        const [mb] = await db.query("SELECT after FROM write_effects WHERE org_id=? AND parent_kind='refund' AND parent_id=? AND kind='membership_back' AND undone_at IS NULL", [orgId, r.id]);
        if (mb) await TERM.turn(db, orgId, { kept: mb.after });   // FIX-272: the member's turn, before anybody is held
        // FIX-249: the person first, then the gift, as a merge does, and from here on whoever the held gift is from
        const held = (await require("./manyGifts").holdWithPeople(db.query, orgId, [giftId, r.id])).gifts, gift = held.find(g => g.id === giftId);
        if (!gift || held.length < 2) { gone = true; return; }
        if (gift.donor_id !== r.gift_donor_id) Object.assign(r, await refundOf(orgId, r.id, db.query));
        if (sent) {
          await db.run(`UPDATE write_effects SET undone_at=NOW(), undone_by=?, undone_by_name=?, undo_reason=?
                         WHERE org_id=? AND parent_kind='refund' AND parent_id=? AND kind IN ('receipt_voided','receipt_issued') AND undone_at IS NULL`,
            [who.id, who.name, `kept: receipt #${sent.receipt_number} went to the donor`, orgId, r.id]);
          // SAFE-4 item 5: the receipts stay, but the thank-you task the refund cancelled or noted comes back
          const back = await WE.reverse(db, orgId, { parentKind: "refund", parentId: r.id }, who, { reason, kinds: ["task_voided", "task_noted", "step_closed", "starts_stopped", "membership_back"] });
          receiptWords = ` Receipt #${sent.receipt_number} already went to ${r.donor_name || "the donor"}, so the receipts stay as they are: issue a corrected one from the gift.${[...back.map(x => x.goOn), WE.keptSentence(back.filter(x => x.newer))].filter(Boolean).map(w => ` ${w}`).join("")}`;
        } else {
          // Is the gift's live receipt still the one this refund left? If not, another refund has been at it since.
          const now = await require("./refundCore").liveReceipt(db.query, orgId, giftId);
          const did = await db.query(`SELECT kind, row_id FROM write_effects WHERE org_id=? AND parent_kind='refund' AND parent_id=? AND kind IN ('receipt_voided','receipt_issued') AND undone_at IS NULL`, [orgId, r.id]);
          movedOn = ((now && now.id) || null) !== ((did.find(x => x.kind === "receipt_issued") || {}).row_id || null);
          if (movedOn) await db.run(`UPDATE write_effects SET undone_at=NOW(), undone_by=?, undone_by_name=?, undo_reason='kept: the receipt is made again for what is left'
                                      WHERE org_id=? AND parent_kind='refund' AND parent_id=? AND kind IN ('receipt_voided','receipt_issued') AND undone_at IS NULL`, [who.id, who.name, orgId, r.id]);
          const back = await WE.reverse(db, orgId, { parentKind: "refund", parentId: r.id }, who, { reason });
          const restored = back.find(x => x.kind === "receipt_voided" && x.ok);
          if (restored) {
            const [rc] = await db.query("SELECT receipt_number FROM receipts WHERE id=? AND org_id=?", [restored.rowId, orgId]);
            receiptWords = rc ? ` Receipt #${rc.receipt_number} is live again.` : "";
          }
          for (const w of [...back.map(x => x.goOn), WE.keptSentence(back)]) if (w) receiptWords += " " + w;
        }
        await PAIRS.removeRefundRows(PAIRS.onClient(client), orgId, [{ id: r.id, amount: r.amount }]);
        await runTx(client, RF.REMARK_IN_FULL_SQL, [giftId, orgId]);
        // FIX-272: another refund of it, still standing, was the one that stopped what the gift started.
        const [other] = await db.query(`SELECT 1 FROM write_effects e JOIN gifts x ON x.org_id = e.org_id AND x.id = e.parent_id AND x.refund_of = ?
           WHERE e.org_id = ? AND e.parent_kind = 'refund' AND e.kind = 'starts_stopped' AND e.undone_at IS NULL AND (e.after->'plans' IS NOT NULL OR e.after->'enrollments' IS NOT NULL) LIMIT 1`, [giftId, orgId]);
        if (other) receiptWords += " What the gift started stays stopped until its other refund is undone too.";
        await require("./giftSignals").changed(orgId, "refund_undone", null, { id: giftId, donor_id: r.gift_donor_id, amount: r.gift_amount, date: r.gift_date }, who, { on: client });   // SIGNALS-1
        await WE.finish(db, orgId, "refund", r.id, who, reason);
      });
      if (gone) return { status: 404, body: { error: "not_found", sentence: "That refund was already undone." } };
      if (movedOn) {
        const day = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
        const rc = await require("./refundCore").settleReceipt({ query, run, issueGiftReceipt }, { orgId, g: { id: giftId, donor_name: r.donor_name }, cents, full: false, day, reason, who, undone: true });
        if (rc.words) receiptWords = ` ${rc.reissued ? `Receipt #${rc.reissued.number} for ${usd(rc.reissued.cents)} is ready.` : rc.words}` + receiptWords;
      }
      if (r.gift_pledge_id) {
        await recalcPledgePayment(r.gift_pledge_id, orgId).catch(() => {});
        await onPledgeSettled(orgId, r.gift_pledge_id, { waiting: true }).catch(e => console.error("[refund-undo] pledge settle:", e.message));   // FIX-270: finished again, so its waiting letter says so again
      }
      await recalcDonorSummary(r.gift_donor_id, orgId).catch(() => {});
      await require("../effects/afterChange").afterChange(orgId, [r.gift_donor_id], { door: "gift_form", recalc: false , starts: false })
        .catch(e => console.error("[refund-undo] after-change:", e.message));
      if (req.audit) { req.audit.entity("gift", giftId, r.donor_name || null); req.audit.action("refund undone");
        req.audit.summary(`Undid the ${usd(cents)} refund of ${r.donor_name || "a donor"}'s ${usd(toC(r.gift_amount))} gift. Reason: ${reason}`); }
      const [left] = await query(RF.REFUNDED_CENTS_SQL, [orgId, giftId]);
      const still = Number(left && left.c) || 0;
      return { status: 200, body: { ok: true, giftId, refundId: r.id, cents, stillRefundedCents: still,
        sentence: `The ${usd(cents)} refund is undone. ${still > 0 ? `${usd(still)} of the ${usd(toC(r.gift_amount))} gift is still refunded.` : `The ${usd(toC(r.gift_amount))} gift counts in full again.`}${receiptWords}` } };
    });
    res.status(out.status).json(out.body);
  }));
  return {};
}

module.exports = { routers, mount, recordRefund };
