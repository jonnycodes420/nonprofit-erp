// shared/numbers/refundUndoState.js · MONEY-2 item 7. WHETHER A REFUND CAN BE UNDONE, ONE RULE.
//
// Fleet (7 to 8 Dec): "Undo refund on a card refund: the dialog says 'Steward can't take it back from here'
// AFTER she clicks it." The server refused a Stripe refund, but the profile decided the button by itself from
// the gift's stripe_payment_id, a field its reader never carried, so every card refund offered Undo. The button
// and the refusal now read this: the server works it out per refund row (GET /donors/:id `undo_refund`) and the
// screen shows what it says.
//   · a refund that went back through Stripe: never Undo. "Refunded through Stripe on <date>", and how to
//     correct it (record a new gift);
//   · a cash or manual refund: Undo for UNDO_DAYS days from when it was recorded, then it stays.
"use strict";
const UNDO_DAYS = 30;   // server/effects/writeEffects.js UNDO_DAYS, the same thirty days
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ""));
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : null;
};
const STRIPE_FIX = "To correct it, record a new gift.";

// { stripe: the refunded gift's stripe_payment_id was set, day: the refund row's date (YYYY-MM-DD),
//   at: when the refund was recorded (Date | ISO) }, now (ms) -> { open, reason, words }
function refundUndoState({ dispute = false, stripe, day, at }, now = Date.now()) {
  // FIX-207: a donor's bank took it. Only the bank can give it back, and then Steward takes the row away itself.
  if (dispute) return { open: false, reason: "dispute", words: require("./disputeRows").noUndo(dayWords(day)) };
  if (stripe) {
    const on = dayWords(day);
    return { open: false, reason: "stripe_refund",
      words: `Refunded through Stripe${on ? ` on ${on}` : ""}. The money went back to the card, so it can't be undone here. ${STRIPE_FIX}` };
  }
  const t = at ? new Date(at).getTime() : NaN;
  if (Number.isFinite(t) && now - t > UNDO_DAYS * 864e5) {
    return { open: false, reason: "too_old", words: `A refund can be undone for ${UNDO_DAYS} days. This one is older, so it stays.` };
  }
  return { open: true, reason: null, words: null };
}

module.exports = { refundUndoState, UNDO_DAYS, STRIPE_FIX };
