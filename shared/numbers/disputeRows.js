// shared/numbers/disputeRows.js · FIX-207. WHAT A DONOR'S BANK TOOK BACK IS A ROW UNDER THE GIFT, ONE FOR EACH DISPUTE.
//
// A lost dispute is a refund row like any other (gifts.refund_of, a minus amount), so every total takes it off by the rule
// it already has. It is named after the dispute (external_id 'dispute:<id>'), which the database refuses twice for one
// organization. Which rows those are, and a gift's dispute_status, are refunds.js's LOSS and LOSS_STATUS. The words are here.
"use strict";
const { DISPUTE_PREFIX: PREFIX, LOSS } = require("./refunds");
const keyOf = disputeId => PREFIX + disputeId;
const isLoss = row => !!row && !!row.refund_of && String(row.external_id || "").startsWith(PREFIX);

const REASON = "Dispute lost: the donor's bank took this back";
const TAKEN = "Taken back by the bank";   // what a list calls the row, where another says Refund
// SQL: that word for refund row `g`.
const ROW_WORD = (g = "g") => `(CASE WHEN ${LOSS(g)} THEN '${TAKEN}' ELSE 'Refund' END)`;
const noUndo = day => `The donor's bank took this back${day ? ` on ${day}` : ""}, so it can't be undone here. If the bank returns it, Steward puts it back.`;

// What the bank holds for good, and what it returned, in cents. Nothing while it decides. Stripe says "lost" for one that was
// partly won too, so a loss is the money it took less the money it gave back.
function held(d) {
  if (d.status !== "lost") return { lost: 0, returned: 0 };
  const moves = (d.balance_transactions || []).filter(t => t && typeof t === "object").map(t => Number(t.amount) || 0);
  const took = -moves.filter(c => c < 0).reduce((n, c) => n + c, 0), back = moves.filter(c => c > 0).reduce((n, c) => n + c, 0), all = Math.round(Number(d.amount) || 0);
  if (!(took > 0)) return { lost: all, returned: 0 };
  // The account's money can be in another currency than the gift: then it is that share of the amount disputed.
  const same = (d.balance_transactions || []).every(t => !t || !t.currency || !d.currency || t.currency === d.currency);
  const returned = Math.min(same ? back : Math.round(all * back / took), same ? took : all);
  return { lost: (same ? took : all) - returned, returned };
}

module.exports = { held, keyOf, isLoss, LOSS, REASON, TAKEN, ROW_WORD, noUndo };
