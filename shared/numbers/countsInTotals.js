// shared/numbers/countsInTotals.js · FIX-66 item 1. A GIFT COUNTS IN A TOTAL ONLY WHEN IT IS CONFIRMED, RECEIVED AND NOT UNDONE.
//
// Jarvis, night of 17 to 18 Dec: a $5,000,000 gift nobody had confirmed sat inside Finance's Unrestricted; a gift dated
// Dec 31 was inside December's and the fiscal year's received totals on Dec 18; and Finance's Overview and its
// Monthly Breakdown were $10 apart for December. Three surfaces, each deciding for itself what counts. Now one rule,
// here, and every total reads it (money.js MONEY and GIFT are built from it, and the ledger's LEDGER_LIVE reads its
// ledger half). A gift counts in a total only when all four hold:
//   1. it is CONFIRMED: a gift saved through "Save anyway?" (giftOutlier.js) or marked "Not confirmed" waits for
//      "The amount is right" (giftCheck.js). Until then it is on file, listed, and on the named line "Waiting to
//      confirm · not counted", and in no total, fund, month or ledger figure;
//   2. it is not UNDONE or voided: a hard credit (a soft or matching credit is recognition, creditTypes.js), not
//      refunded in full for a count (its refund row nets the money to $0, refunds.js);
//   3. it is RECEIVED by `asOf`: its date, and its scheduled day if it has one (scheduled.js), is on or before the
//      org's today (or the `asOf` a report asks for). A gift typed for Dec 31 counts from Dec 31, whatever door
//      wrote it and whether or not that door stamped scheduled_on;
//   4. its person is not deleted (the trash) and not ERASED. An erased person's gifts stay on file with no name and
//      show only on the named "erased" line (allGifts.js erasedLine), never inside a total.
// money.js holds MONEY, GIFT and LIVE (arch-check's money-predicates home); this file holds the four parts they are
// built from, so a reader that needs one part (the waiting line, the erased line) names it instead of copying it.
"use strict";
const { NOT_CREDIT, isCredit } = require("../../server/money/creditTypes");
const { DUE, RECEIVED_ON } = require("./scheduled");
const { UNCONFIRMED, CONFIRMED, isUnconfirmed } = require("./giftCheck");

// SQL: gift row `g` is received on or before `asOf` (an SQL 'YYYY-MM-DD' expression; the org's today by default:
// scheduled.js DUE, the later of its date and its scheduled day).
const RECEIVED = (g = "g", asOf = null) => (asOf ? `(${RECEIVED_ON(g)} <= ${asOf})` : DUE(g));
// SQL: gift row `g` counts in a money total (a refund row is money that went back out and comes off).
const COUNTS_ROW = (g = "g", asOf = null) => `(${NOT_CREDIT(g)} AND ${CONFIRMED(g)} AND ${RECEIVED(g, asOf)})`;
// SQL: person `d` counts: not in the trash and not erased.
const PERSON_COUNTS = (d = "d") => `(${d}.deleted_at IS NULL AND ${d}.erased_at IS NULL)`;
// SQL: the whole rule, for gift `g` of person `d`.
const COUNTS = (g = "g", d = "d", asOf = null) => `(${COUNTS_ROW(g, asOf)} AND ${PERSON_COUNTS(d)})`;
// FIX-70 item 5 · SQL: the whole rule on a gift row alone, for a read with no donors join (a page's, a fundraiser's or a
// campaign's gifts): the row counts, and its person, if it names one, is not in the trash and not erased.
const COUNTS_ALONE = (g = "g", asOf = null) => `(${COUNTS_ROW(g, asOf)}
   AND NOT EXISTS (SELECT 1 FROM donors dx WHERE dx.id = ${g}.donor_id AND dx.org_id = ${g}.org_id AND NOT ${PERSON_COUNTS("dx")}))`;
// SQL: ledger row `t` (fin_transactions) is not the line of a gift that does not count: a gift nobody confirmed, or a
// gift of an erased person. (The trash and the scheduled day are LEDGER_NOT_TRASHED and LEDGER_DUE in money.js.)
// SQL on a gift row alone (no donors join in the caller): its person is not erased. For a gift set read without a person.
const GIFT_PERSON_NOT_ERASED = (g = "g") => `NOT EXISTS (SELECT 1 FROM donors ex WHERE ex.id = ${g}.donor_id AND ex.org_id = ${g}.org_id AND ex.erased_at IS NOT NULL)`;
const LEDGER_GIFT_COUNTS = (t = "ft") => `NOT EXISTS (SELECT 1 FROM gifts cg LEFT JOIN donors cd ON cd.id = cg.donor_id AND cd.org_id = cg.org_id
    WHERE cg.org_id = ${t}.org_id AND cg.id = ${t}.gift_id AND (${UNCONFIRMED("cg")} OR cd.erased_at IS NOT NULL))`;

// JS: the same rule for a gift already read. gift: { amount, date, type | gift_type, scheduled_on, amount_asked_at,
// amount_confirmed_at, donor_deleted_at | deleted_at, erased_at | donor_erased_at }. asOf: 'YYYY-MM-DD' (the org's today).
function countsInTotals(gift, asOf) {
  if (!gift) return false;
  if (isCredit(gift.type ?? gift.gift_type)) return false;
  if (isUnconfirmed(gift) || gift.unconfirmed === true) return false;
  if (gift.erased_at || gift.donor_erased_at || gift.donor_deleted_at) return false;
  const iso = v => { const s = String(v || "").slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ""; };
  const on = [iso(gift.scheduled_on ?? gift.scheduledOn), iso(gift.date)].sort().pop();
  if (asOf) return !on || on <= String(asOf).slice(0, 10);
  return gift.scheduled !== true;
}
// JS: why a gift on file is not in a total, in the words its row says; null when it counts.
function notCountedWords(gift, asOf) {
  if (!gift || countsInTotals(gift, asOf)) return null;
  if (isCredit(gift.type ?? gift.gift_type)) return "Credit, not money";
  if (isUnconfirmed(gift) || gift.unconfirmed === true) return "Not confirmed · not in any total";
  if (gift.erased_at || gift.donor_erased_at) return "Gift of an erased record · on the erased line only";
  if (gift.donor_deleted_at) return "In the trash · not counted";
  return "Scheduled, not counted yet";
}

// The named line beside a total: the gifts on file that wait for "The amount is right".
const WAITING_LABEL = "Waiting to confirm · not counted";
const WAITING_SENTENCE = "Gifts saved through \"Save anyway?\" or marked not confirmed. They are on file and in no total, fund, month or ledger figure until someone presses \"The amount is right\" on the gift.";
// { n, cents, sentence } for the org's unconfirmed gifts (received, of people who count), or null when there are none.
async function waitingToConfirm(query, orgId) {
  const [r] = await query(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS cents
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND ${UNCONFIRMED("g")} AND ${NOT_CREDIT("g")} AND ${RECEIVED("g")} AND ${PERSON_COUNTS("d")}`, [orgId]);
  const n = Number(r && r.n) || 0, cents = Number(r && r.cents) || 0;
  if (!n) return null;
  return { n, cents, amount: cents / 100, label: WAITING_LABEL, sentence: WAITING_SENTENCE };
}

module.exports = { GIFT_PERSON_NOT_ERASED, RECEIVED, RECEIVED_ON, COUNTS_ROW, PERSON_COUNTS, COUNTS, COUNTS_ALONE, LEDGER_GIFT_COUNTS, countsInTotals, notCountedWords,
  WAITING_LABEL, WAITING_SENTENCE, waitingToConfirm };
