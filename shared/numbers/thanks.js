// shared/numbers/thanks.js · FLOWS-14 item 5, THANKS-1 item 1. WHICH GIFTS ARE THANKED, AND WHICH WAIT.
//
// One rule, read by the profile's Thank-yous count, Home's org-wide "gifts not
// yet thanked", the starters' "awaiting thanks", the dashboard's thank-you list,
// the backlog, the thank-you task, Atlas, Ask and the Report builder's "Thanked"
// column: a gift waits for thanks when it is a gift (above $0 and not refunded
// in full, giftCount.KEPT) and it is not THANKED. A refund row is not a gift,
// and a gift refunded in full needs no thank-you; the row says "Refunded, no
// thank-you needed" (shared/thankState.js).
//
// THANKS-1: what "thanked" is. `gifts.acknowledgement_sent` is the IRS fact ("a
// written acknowledgment exists"): the receipt writer sets it the moment the PDF
// is made (server/boot/helpers-3.js). It is NOT a thank-you, and no screen reads
// it as one (scripts/ci/ack-read-scan.js holds that line). A gift is thanked when
//   · `thanked_at` is set: written only by the thank-you paths (outreach/thanks.js
//     send and mark, the task's Done, Atlas's, the call logged on Home, the gift
//     form's "Thanked" box); or
//   · it is a LEGACY thank-you: marked acknowledged before `thanked_at` existed
//     (or by an import) and no receipt was ever made for it, so the mark can only
//     have meant a thank-you. A gift whose only acknowledgment is a receipt is
//     "Receipt issued, not thanked yet", which is the truth.
"use strict";
const { KEPT } = require("./giftCount");

// SQL: `what` of the receipts `r` that `where` names: the one reading of the table for this file and finishedGifts.js.
const RECEIPTS = (what, r, where) => `SELECT ${what} FROM receipts ${r} WHERE ${where}`;
const OF_GIFT = (r, g) => `${r}.org_id = ${g}.org_id AND ${r}.gift_id = ${g}.id AND ${r}.type = 'gift'`;
// SQL: a receipt (live or voided) was made for gift row `g`.
const HAS_RECEIPT = (g = "g") => `EXISTS (${RECEIPTS("1", "rcpt", OF_GIFT("rcpt", g))})`;

// FIX-108: a gift thanked in an old system, on a day nobody knows, that then got a receipt. The receipt writer leaves this
// word in `acknowledged_via`, so making the receipt never turns "Thanked" back into "Not thanked yet".
const OLD_SYSTEM = "old system";
// SQL: marked acknowledged with no thank-you clock and no receipt behind the mark.
const LEGACY = (g = "g") =>
  `(${g}.thanked_at IS NULL AND COALESCE(${g}.acknowledgement_sent, false) AND (NOT ${HAS_RECEIPT(g)} OR COALESCE(${g}.acknowledged_via, '') = '${OLD_SYSTEM}'))`;
// SQL: gift row `g` is thanked only by an old system's mark, and a receipt about to be made would take that away. A letter she
// marked sent and said was NOT a thank-you (receipts/letters.js, via 'letter') is not one: its gift goes back to waiting. Nor is
// one already carrying the word above, whose mark now holds its receipt's time.
const OLD_THANKS_TO_KEEP = (g = "g") => `(${LEGACY(g)} AND COALESCE(${g}.acknowledged_via, '') NOT IN ('letter', '${OLD_SYSTEM}'))`;
// SQL SET fragment for that gift: the day it was marked, where there is one, else the word above. Run before the receipt's row
// is written.
const KEEP_OLD_THANKS_SET = `thanked_at = acknowledgement_sent_at,
   acknowledged_via = CASE WHEN acknowledgement_sent_at IS NULL THEN '${OLD_SYSTEM}' ELSE acknowledged_via END`;

// SQL: gift row `g` has been thanked.
const THANKED = (g = "g") => `(${g}.thanked_at IS NOT NULL OR ${LEGACY(g)})`;

// SQL: gift row `g` was thanked in an old system on a day nobody knows, and has a receipt since. Its mark's time is the receipt's.
const DAY_UNKNOWN = (g = "g") => `(${g}.thanked_at IS NULL AND COALESCE(${g}.acknowledgement_sent, false) AND COALESCE(${g}.acknowledged_via, '') = '${OLD_SYSTEM}')`;
// SQL: when gift row `g` was thanked (null: not thanked, or a legacy mark with no date).
const THANKED_AT = (g = "g") => `COALESCE(${g}.thanked_at, CASE WHEN ${LEGACY(g)} AND NOT ${DAY_UNKNOWN(g)} THEN ${g}.acknowledgement_sent_at END)`;

// SQL: gift row `g` waits for a thank-you.
const AWAITING = (g = "g") => `(NOT ${THANKED(g)} AND ${KEPT(g)})`;

// SQL SET fragment for taking a thank-you back (an Undo, an un-ticked box) on
// `UPDATE gifts`: the clock clears, and the acknowledgment mark goes back to
// what the receipts say (a receipt's mark is never taken back with a thank-you).
const UNTHANK_SET =
  `thanked_at = NULL, acknowledgement_sent = ${HAS_RECEIPT("gifts")},
   acknowledgement_sent_at = CASE WHEN ${HAS_RECEIPT("gifts")} THEN acknowledgement_sent_at END,
   acknowledged_by = NULL, acknowledged_by_name = NULL, acknowledged_via = NULL`;

// SQL: the gift's live receipt as { number, sent } (null when none).
const RECEIPT_JSON = (g = "g") =>
  `(${RECEIPTS("json_build_object('number', rl.receipt_number, 'sent', rl.sent_at IS NOT NULL)", "rl", `${OF_GIFT("rl", g)} AND rl.voided_at IS NULL`)}
     ORDER BY rl.created_at DESC LIMIT 1)`;

// ATLAS-9: one person's gifts waiting for a thank-you, newest first, as the profile's
// Thank-yous rail reads them (since the org's Steward start; an imported gift is history).
async function awaitingFor(query, orgId, donorId, since) {
  return query(`SELECT g.id, g.amount, LEFT(g.date, 10) AS date FROM gifts g
                 WHERE g.org_id = ? AND g.donor_id = ? AND COALESCE(g.is_sample, false) = false AND g.date IS NOT NULL
                   ${since ? "AND g.date >= ?" : ""} AND ${AWAITING("g")}
                 ORDER BY g.date DESC, g.id DESC`, since ? [orgId, donorId, since] : [orgId, donorId]);
}

// NUMBERS-8 item 5 (W-1125-Finance-T7): a column that answers "Thanked?" for gift row `g`, on the
// one rule: true when thanked, false when it waits for a thank-you (AWAITING, Home's count), and
// null when a thank-you is not owed at all (a refund row, a gift refunded in full). So a report's
// "Thanked = No" is exactly Home's "not yet thanked", window for window.
const THANKED_OR_AWAITING = (g = "g") => `(CASE WHEN ${THANKED(g)} THEN true WHEN ${AWAITING(g)} THEN false END)`;

// FIX-70 · the same rule for a product that holds gift ids and not the gifts (a draft, a task, a step).
// SQL: any of `ids` (a text[] expression) still awaits thanks; and gift `id` was thanked after `at`.
const ANY_AWAITING = (org, ids) => `EXISTS (SELECT 1 FROM gifts aw WHERE aw.org_id = ${org} AND aw.id = ANY(${ids}) AND ${AWAITING("aw")})`;
const THANKED_SINCE = (org, id, at) => `EXISTS (SELECT 1 FROM gifts ts WHERE ts.org_id = ${org} AND ts.id = ${id} AND ${THANKED("ts")}
    AND ${at} < COALESCE(ts.thanked_at, ts.acknowledgement_sent_at, NOW()))`;
// Of these gifts, the thanked ones with their person; and, of a draft's gifts, the ones its letter names: those still
// waiting (one thanked another way, or refunded, is not thanked again by sending it), or all of them when none is.
const thankedOf = (query, orgId, ids) => query(`SELECT g.id, g.donor_id FROM gifts g WHERE g.org_id = ? AND g.id = ANY(?::text[]) AND ${THANKED("g")}`, [orgId, ids]);
async function namedOf(query, orgId, draft) {
  const all = [...new Set([draft.gift_id, ...(draft.also_gift_ids || [])].filter(Boolean))];
  const left = (await query(`SELECT g.id FROM gifts g WHERE g.org_id = ? AND g.id = ANY(?::text[]) AND ${AWAITING("g")}`, [orgId, all])).map(r => r.id);
  return left.length ? all.filter(id => left.includes(id)) : all;
}

module.exports = { OLD_THANKS_TO_KEEP, DAY_UNKNOWN, RECEIPTS, OF_GIFT, KEEP_OLD_THANKS_SET, ANY_AWAITING, THANKED_SINCE, thankedOf, namedOf, THANKED_OR_AWAITING, awaitingFor, AWAITING, THANKED, THANKED_AT, LEGACY, HAS_RECEIPT, UNTHANK_SET, RECEIPT_JSON };
