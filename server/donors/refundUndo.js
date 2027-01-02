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
// Its steps are refundTakeBack.js (FIX-207), which a dispute the bank gives back goes through too.
"use strict";

const express = require("express");
const WE = require("../effects/writeEffects");
const BACK = require("./refundTakeBack");
const STARTS = require("../core/giftStarts"), TERM = require("../core/renewalBack");
const RF = require("../../shared/numbers/refunds");
const { isLoss } = require("../../shared/numbers/disputeRows");
const UNDO_STATE = require("../../shared/numbers/refundUndoState");

const routers = { r1: express.Router() };
const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const toC = v => Math.round((Number(v) || 0) * 100);

// Called by POST /gifts/:id/refund once the refund row and its receipt work are written.
async function recordRefund(ctx, { orgId, g, refundId, cents, reason, who, voided, reissued, usd: money, dispute = false }) {
  if (!refundId) return;
  const db = { query: ctx.query, run: ctx.run };
  const parent = { orgId, kind: "refund", id: refundId, donorId: g.donor_id, who };
  await WE.begin(db, { ...parent,
    sentence: dispute ? `The bank took back ${money(cents)} of ${g.donor_name || "a donor"}'s ${money(toC(g.amount))} gift.` : `Refunded ${money(cents)} of ${g.donor_name || "a donor"}'s ${money(toC(g.amount))} gift. Reason: ${reason}`,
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
  const { query, requireAuth, checkWriteAccess, wrap, actor, withAdvisoryLock } = ctx;
  const app = routers.r1;

  const refundOf = (orgId, id) => BACK.refundOf(query, orgId, id);
  // MONEY-2 item 7: the one rule (shared/numbers/refundUndoState.js), also what the profile's row shows.
  function refusal(r) {
    if (!r) return { status: 404, body: { error: "not_found", sentence: "That refund is no longer on file." } };
    const st = UNDO_STATE.refundUndoState({ dispute: isLoss(r), stripe: !!r.gift_stripe, day: r.date, at: r.recorded_at || r.created_at });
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
      const back = await BACK.takeBack(ctx, { orgId, refundId: r.id, who, reason });
      if (back.gone) return { status: 404, body: { error: "not_found", sentence: "That refund was already undone." } };
      r.donor_name = back.donorName;
      if (req.audit) { req.audit.entity("gift", giftId, r.donor_name || null); req.audit.action("refund undone");
        req.audit.summary(`Undid the ${usd(cents)} refund of ${r.donor_name || "a donor"}'s ${usd(toC(r.gift_amount))} gift. Reason: ${reason}`); }
      const [left] = await query(RF.REFUNDED_CENTS_SQL, [orgId, giftId]);
      const still = Number(left && left.c) || 0;
      return { status: 200, body: { ok: true, giftId, refundId: r.id, cents, stillRefundedCents: still,
        sentence: `The ${usd(cents)} refund is undone. ${still > 0 ? `${usd(still)} of the ${usd(toC(r.gift_amount))} gift is still refunded.` : `The ${usd(toC(r.gift_amount))} gift counts in full again.`}${back.words}` } };
    });
    res.status(out.status).json(out.body);
  }));
  return {};
}

module.exports = { routers, mount, recordRefund };
