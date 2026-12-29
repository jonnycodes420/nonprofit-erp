// server/donors/refundAfter.js · FIX-205. WHAT FOLLOWS A SAVED REFUND, AND CAN NEVER UNSAY IT.
//
// The refund is on the gift, and a card may already have it back, before any of this runs. So nothing here throws: each
// step is its own transaction, tried again if it fails, and one that still can't be done is said in the answer's words.
//   settleReceipt   the gift's receipt, voided and issued again for what is left. The new one and the void of the old one
//                   are saved together (issueGiftReceipt's `replaces`), so the donor is never between the two: a receipt
//                   that couldn't be updated still stands, and its own line offers "Void and reissue" (receipts/drift.js)
//   step            the Undo header, the thank-you work
"use strict";
const Q = require("../db/query");
const { onFile } = require("./refundOnce");
const { storedCentsOr0: toC } = require("../money/cents");
const TRIES = 3;
// Whether to try again, after a pause. "Busy" has already waited three seconds for a connection, and this keeps the gift's
// lock and its connection meanwhile, so it asks once more and then lets go.
const again = async (e, go) => {
  if (go >= (e.code === "busy" ? 2 : TRIES)) return false;
  await new Promise(r => setTimeout(r, 150 * go));
  return true;
};

// fn in one transaction. Its answer, or null when it can't be done.
async function step(name, giftId, fn) {
  for (let go = 1; go <= TRIES; go++) {
    try { return await Q.withAmbientTransaction(() => fn(go)); }
    catch (e) { console.error(`[refund] gift ${giftId}: ${name}, try ${go}:`, e.message); if (!await again(e, go)) break; }
  }
  return null;
}

// { voided, reissued, words, left }: what became of the receipt, and whether it is left for a person to put right.
async function settleReceipt(ctx, { orgId, g, refundId, cents, full, day, reason, who, usd }) {
  const { query, run, issueGiftReceipt } = ctx;
  let old = null;
  const named = r => ({ id: r.id, number: r.receipt_number });
  const issued = r => ({ ...named(r), cents: toC(r.amount) });
  for (let go = 1; go <= TRIES; go++) {
    try {
      // The gift as it is now, not as it was saved: another refund of it may have been saved since.
      const now = await onFile(query, orgId, g.id);
      const [rc] = await query(`SELECT id, receipt_number, amount, created_at >= (SELECT created_at FROM gifts WHERE id=? AND org_id=?) AS since
          FROM receipts WHERE gift_id=? AND org_id=? AND type='gift' AND voided_at IS NULL`, [refundId, orgId, g.id, orgId]);
      if (!rc) return { voided: old && named(old), reissued: null, words: old ? `Receipt #${old.receipt_number} is void.` : null };
      // Already made for what is left: by a try before this one whose answer was lost, or by the other refund.
      if (rc.since && toC(rc.amount) === now.left) return old && old.id !== rc.id ? said(old, rc) : { voided: null, reissued: null, words: null };
      old = rc;
      const why = `Refunded ${usd(cents)} on ${day} (${reason}). Voided by ${who.name}.`;
      const letGo = words => run("UPDATE receipts SET voided_at=NOW(), void_reason=? WHERE id=? AND org_id=? AND voided_at IS NULL", [words, rc.id, orgId]);
      if (now.left > 0) {
        const [o] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
        const [d] = await query("SELECT * FROM donors WHERE id=? AND org_id=?", [now.row.donor_id, orgId]);
        const r = await issueGiftReceipt({ ...g, ...now.row, amount: now.left / 100, refund_net: true, refunded_in_full: false }, o, d,
          { send: false, by: who, manual: true, replaces: { id: rc.id, letGo: n => letGo(`${why} Reissued as #${n} for ${usd(now.left)}.`) } });
        if (r && r.created) return said(rc, r.receipt);
        if (r && (r.skipped === "gift_changed" || r.skipped === "gift_removed")) throw new Error(r.skipped);   // read it again
      }
      // Nothing is left, or this gift can't have a receipt now: the old one is only voided.
      await letGo(why);
      return { voided: named(rc), reissued: null, words: `Receipt #${rc.receipt_number} is void.` };
    } catch (e) { console.error(`[refund] gift ${g.id}: its receipt, try ${go}:`, e.message); if (!await again(e, go)) break; }
  }
  return { voided: null, reissued: null, left: true, words: old
    ? `Receipt #${old.receipt_number} could not be updated just now, so it still says ${usd(toC(old.amount))}. Use "${full ? "Void this receipt" : "Void and reissue"}" beside it on the Giving tab.`
    : "Its receipt could not be checked just now. Look at it on the Giving tab." };

  function said(was, is) { return { voided: named(was), reissued: issued(is), words: `Receipt #${was.receipt_number} is void, and #${is.receipt_number} for ${usd(toC(is.amount))} is ready.` }; }
}

module.exports = { step, settleReceipt };
