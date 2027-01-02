// server/donors/refundOnce.js · FIX-205. A REFUND IS SAVED ONLY IF THE GIFT IS STILL AS IT WAS READ.
//
// The gift's lock (`gift:<id>`) keeps two refunds apart until its connection drops, and it never kept Stripe's own message
// from being about a refund already on its way. So the database decides: in ONE transaction the gift's row is held, what
// is on file is read again and compared with what the caller read, and the refund, its books line, the "refunded in full"
// mark and the person's totals are saved together. If anything moved, nothing is saved and the caller hears how it stands.
//
//   onFile(query, orgId, giftId, { hold })   the gift as it is now: { gone, row, giftC, rows, disputed, facts, known, left }, in cents
//     rows   refunds of it kept as rows of their own (staff, a connected company, a lost dispute)
//     disputed  the part of rows a bank took (FIX-207). Stripe never counts it as refunded
//     facts  what Stripe took off the gift itself, or took it away for (gift_refund_facts)
//     known  every refund on file: both, without what a bank took. It is what Stripe's own refund total is held against. left: what of the gift can still be given back
//   saveOnce({ orgId, giftId, was, refundId }, save)   save(books, row) writes; `was` is the onFile the caller decided on
//     `first` runs at the start of that transaction and only holds things
//     → { moved: true, now } or { moved: false, row, w: what save answered }. Throws with notSaved when nothing could be saved.
//
// Nothing in here asks anybody outside the database, so the row is held for a few statements and no longer.
"use strict";
const Q = require("../db/query");
const { holdWithPeople } = require("./manyGifts");
const { ON_FILE_SQL } = require("../../shared/numbers/refundFacts");
const { storedCentsOr0 } = require("../money/cents");
const whole = v => Math.round(Number(v || 0));
const pause = ms => new Promise(r => setTimeout(r, ms));
const REFUSED = /^(22|23|42|P0|25P02)/;   // the database said no to what was written; anything else may pass

async function onFile(query, orgId, giftId, { hold = false } = {}) {
  // The person first and then the gift, as a merge and a group's decision hold them (manyGifts.js).
  const [row] = hold ? (await holdWithPeople(query, orgId, [giftId])).gifts : await query("SELECT * FROM gifts WHERE id=? AND org_id=?", [giftId, orgId]);
  const [r] = await query(ON_FILE_SQL, [orgId, giftId, orgId, giftId]);
  const giftC = row ? storedCentsOr0(row.amount) : 0, rows = whole(r.rows), facts = whole(r.facts), disputed = whole(r.disputed);
  return { gone: !row, row: row || null, giftC, rows, disputed, facts, known: rows - disputed + facts, left: row ? giftC - rows : 0 };
}
const asItWas = (was, now) => !now.gone && now.giftC === was.giftC && now.rows === was.rows && now.facts === was.facts;

async function saveOnce({ orgId, giftId, was, refundId, first = null }, save) {
  let books = true, last;
  for (let go = 1; go <= 4; go++) {
    try {
      return await Q.withAmbientTransaction(async () => {
        if (first) await first();   // FIX-272: what has to be held before the person is
        const now = await onFile(Q.query, orgId, giftId, { hold: true });
        if (!asItWas(was, now)) {
          // A try before this one may have been saved, and only its answer lost: then this is that refund.
          if (go > 1 && (await Q.query("SELECT 1 FROM gifts WHERE id=? AND org_id=?", [refundId, orgId])).length) return { moved: false, row: now.row, w: { gift: { id: refundId } } };
          return { moved: true, now };
        }
        return { moved: false, row: now.row, w: await save(books, now.row) };
      });
    } catch (e) {
      last = e;
      if (REFUSED.test(e.code || "")) {
        if (!books) break;
        books = false;   // a refund the books refuse is still a refund: Finance's Post to the books finds it
        console.error(`[refund] gift ${giftId}: saving the refund with its books line was refused (${e.code} ${e.message}); trying without the line`);
      } else await pause(150 * go);
    }
  }
  throw Object.assign(last, { notSaved: true });
}

module.exports = { onFile, asItWas, saveOnce };
