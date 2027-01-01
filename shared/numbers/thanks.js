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
//   · it is a LEGACY thank-you: marked acknowledged before `thanked_at` existed,
//     with no receipt ever made for it and no tax letter marked sent, so the mark
//     can only have meant a thank-you. A gift whose only acknowledgment is a
//     receipt is "Receipt issued, not thanked yet", which is the truth.
//
// FIX-156: a printed tax letter marked sent, "This letter was their thank-you" left off, is its own fact too: `tax_letter_at`
// (server/donors/taxLetter.js), never `acknowledged_via`, which says how somebody was thanked. Letters marked before that column
// left the same marks as an old thank-you; the two days below tell them apart, here and nowhere else.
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
// FIX-156, the two days. No tax letter could be marked sent before the first (commit 5666d11ce), and by then every real
// thank-you set `thanked_at`. A gift added from the second on has the date of every mark it ever got (saved since Sep 16,
// 2026, 322071d18, and two weeks for production to have it), and a mark's date is never written over. So a letter mark from
// the first day on, with no thank-you's date, is
//   · only a tax letter, on a gift added from the second day on: it waits;
//   · on an older gift, either: it may have been thanked before marks had dates, and the letter put its own there. It stays
//     Thanked, on a day nobody knows, because the other guess asks for a second thank-you.
const LETTERS_FROM = "2026-11-24 22:53:39+00", ALL_DATED_FROM = "2026-10-01 00:00:00+00";
// Every rule below answers true or false, never null: a null would drop the gift from the thanked and the waiting alike.
const LETTER_MARK = (g) => `COALESCE(${g}.tax_letter_at IS NULL AND ${g}.thanked_at IS NULL AND ${g}.acknowledgement_sent AND ${g}.acknowledged_via = 'letter' AND ${g}.acknowledgement_sent_at >= '${LETTERS_FROM}', false)`;
const ALL_DATED = (g) => `COALESCE(${g}.created_at >= '${ALL_DATED_FROM}', false)`;
const OLD_TAX_LETTER = (g = "g") => `(${LETTER_MARK(g)} AND ${ALL_DATED(g)})`;
const CANT_TELL = (g = "g") => `(${LETTER_MARK(g)} AND NOT ${ALL_DATED(g)} AND NOT ${HAS_RECEIPT(g)})`;
// SQL: when gift row `g`'s tax letter was marked sent (null: none, or not known). An old one's day is its mark's, unless a
// receipt was there first: then the mark holds the receipt's.
const TAX_LETTER_AT = (g = "g") => `COALESCE(${g}.tax_letter_at, CASE WHEN ${OLD_TAX_LETTER(g)}
    AND NOT EXISTS (${RECEIPTS("1", "rcpt", `${OF_GIFT("rcpt", g)} AND rcpt.created_at <= ${g}.acknowledgement_sent_at`)}) THEN ${g}.acknowledgement_sent_at END)`;
// SQL: marked acknowledged with no thank-you clock, and no receipt or tax letter behind the mark.
const LEGACY = (g = "g") =>
  `(${g}.thanked_at IS NULL AND COALESCE(${g}.acknowledgement_sent, false) AND (COALESCE(${g}.acknowledged_via, '') = '${OLD_SYSTEM}'
    OR (${g}.tax_letter_at IS NULL AND NOT ${OLD_TAX_LETTER(g)} AND NOT ${HAS_RECEIPT(g)})))`;
// SQL: gift row `g` is thanked only by an old mark, and a receipt or a tax letter about to be written would take that away. One
// already carrying the word above is kept: its mark may hold its receipt's time.
const OLD_THANKS_TO_KEEP = (g = "g") => `(${LEGACY(g)} AND COALESCE(${g}.acknowledged_via, '') <> '${OLD_SYSTEM}')`;
// SQL SET fragment for that gift, on `UPDATE gifts g`: the day it was marked, where that is the thank-you's, else the word
// above. Run before the receipt or the letter is written, in its transaction.
const KEEP_OLD_THANKS_SET = `thanked_at = CASE WHEN NOT ${CANT_TELL("g")} THEN g.acknowledgement_sent_at END,
   acknowledged_via = CASE WHEN g.acknowledgement_sent_at IS NULL OR ${CANT_TELL("g")} THEN '${OLD_SYSTEM}' ELSE g.acknowledged_via END`;

// SQL: gift row `g` has been thanked.
const THANKED = (g = "g") => `(${g}.thanked_at IS NOT NULL OR ${LEGACY(g)})`;

// SQL: gift row `g` was thanked on a day nobody knows, and its mark's time is something else's: its receipt's, or a tax letter's.
const DAY_UNKNOWN = (g = "g") => `(${g}.thanked_at IS NULL AND COALESCE(${g}.acknowledgement_sent, false) AND (COALESCE(${g}.acknowledged_via, '') = '${OLD_SYSTEM}' OR ${CANT_TELL(g)}))`;
// SQL: when gift row `g` was thanked (null: not thanked, or a legacy mark with no date).
const THANKED_AT = (g = "g") => `COALESCE(${g}.thanked_at, CASE WHEN ${LEGACY(g)} AND NOT ${DAY_UNKNOWN(g)} THEN ${g}.acknowledgement_sent_at END)`;

// SQL: gift row `g` waits for a thank-you.
const AWAITING = (g = "g") => `(NOT ${THANKED(g)} AND ${KEPT(g)})`;

// SQL: a written acknowledgment stands behind gift row `g`'s mark, whoever was thanked: a receipt, or a tax letter in its own
// column. (Never the two days' rule here: it reads `acknowledged_via`, which the same write clears.)
const WRITTEN = (g = "g") => `(${g}.tax_letter_at IS NOT NULL OR ${HAS_RECEIPT(g)})`;
// SQL SET fragment for taking a thank-you back (an Undo, an un-ticked box) on
// `UPDATE gifts`: the clock clears, and the acknowledgment mark goes back to
// what the receipts and tax letters say (their mark is never taken back with a thank-you).
const UNTHANK_SET =
  `thanked_at = NULL, acknowledgement_sent = ${WRITTEN("gifts")},
   acknowledgement_sent_at = CASE WHEN ${WRITTEN("gifts")} THEN acknowledgement_sent_at END,
   acknowledged_by = NULL, acknowledged_by_name = NULL, acknowledged_via = NULL`;
// FIX-156: a tax letter marked before it had columns moves into them, with its own day (none, where a receipt's took its place) and
// whoever marked it, and leaves who thanked and how free. Called first, in the same transaction, by whatever is about to thank
// a gift, keep its marks for an Undo, or clear them: each of those would otherwise lose the letter or sign the thanks with it.
const moveOldLetter = (run, orgId, ids) => run(`UPDATE gifts g SET tax_letter_at = ${TAX_LETTER_AT("g")},
    tax_letter_by = CASE WHEN ${TAX_LETTER_AT("g")} IS NOT NULL THEN g.acknowledged_by END, tax_letter_by_name = CASE WHEN ${TAX_LETTER_AT("g")} IS NOT NULL THEN g.acknowledged_by_name END,
    acknowledged_by = NULL, acknowledged_by_name = NULL, acknowledged_via = NULL
  WHERE g.org_id = ? AND g.id = ANY(?::text[]) AND ${OLD_TAX_LETTER("g")}`, [orgId, [].concat(ids)]);
// FIX-156: an Undo that puts a gift's marks back as they were before the thanks calls this next, in its transaction: a receipt
// or a tax letter made in between keeps its mark, on its own day.
const keepWritten = (run, orgId, ids) => run(`UPDATE gifts g SET acknowledgement_sent = true, acknowledgement_sent_at = COALESCE(g.acknowledgement_sent_at,
    LEAST(g.tax_letter_at, (${RECEIPTS("MIN(rcpt.created_at)", "rcpt", OF_GIFT("rcpt", "g"))})))
  WHERE g.org_id = ? AND g.id = ANY(?::text[]) AND NOT COALESCE(g.acknowledgement_sent, false) AND ${WRITTEN("g")}`, [orgId, ids]);
// And a gift that WAS thanked before them, by an old mark that receipt or letter now hides, is thanked still, on the day `at`
// (null: nobody knows).
const keepThanked = (run, orgId, id, at) => run(`UPDATE gifts g SET thanked_at = ?::timestamptz, acknowledged_via = CASE WHEN ?::timestamptz IS NULL THEN '${OLD_SYSTEM}' ELSE g.acknowledged_via END
  WHERE g.org_id = ? AND g.id = ? AND NOT ${THANKED("g")}`, [at, at, orgId, id]);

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

// SQL: gifts with ids `a` and `b` of org `org` have the same day.
const SAME_DAY = (org, a, b) => `EXISTS (SELECT 1 FROM gifts sa JOIN gifts sb ON sb.org_id = sa.org_id AND sb.date = sa.date WHERE sa.org_id = ${org} AND sa.id = ${a} AND sb.id = ${b})`;

// How the letter for a finished pledge begins (FIX-270): then " of $200", or " with your gift" (FIX-301).
const FINISHING = "Thank you for finishing your pledge";

module.exports = { FINISHING, SAME_DAY, moveOldLetter, WRITTEN, keepWritten, keepThanked, OLD_TAX_LETTER, CANT_TELL, TAX_LETTER_AT, OLD_THANKS_TO_KEEP, DAY_UNKNOWN, RECEIPTS, OF_GIFT, KEEP_OLD_THANKS_SET, ANY_AWAITING, THANKED_SINCE, thankedOf, namedOf, THANKED_OR_AWAITING, awaitingFor, AWAITING, THANKED, THANKED_AT, LEGACY, HAS_RECEIPT, UNTHANK_SET, RECEIPT_JSON };
