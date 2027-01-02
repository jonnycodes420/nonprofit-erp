// server/finance/ledgerLines.js · FLOWS-11 (W-1114-Finance-05X). TRANSACTIONS SHOWS A SPLIT GIFT
// AS ITS FUNDS.
//
// A $200 gift split $120 General Operating and $80 Scholarship Fund is one ledger row, stamped on
// the gift's largest line's fund (GIFTS-2). Fund Balances reads the ledger through
// fundLines.LEDGER_FUND_ROWS, which cuts that row by its lines; Transactions read the raw row, so
// it said "+$200 General Operating" and a fund filter could never foot to the fund's balance.
// Transactions now reads the same cut: one line per fund, each carrying the row it belongs to
// (`split_lines`, `row_amount`), so the screen groups them under the one gift. A refund of a split gift is cut by the gift's lines too (FIX-227).
//
// HONEST-9 item 2 (fleet: "The gift is fundless in the gift record, Finance 'Gifts with no fund,' and Reports
// 'Unrestricted (no fund),' but Finance Transactions shows the same gift as 'General Operating.'"). The ledger row of a
// gift that names no fund is posted to the org's default fund (recordGift's Rule 3, defaultFund.js), and Transactions
// printed that row's fund as the gift's. A row that is a gift's now names the GIFT's fund, read through
// fundLines.GIFT_FUND_ROWS, the cut Finance's "Gifts with no fund" and Reports' Gifts by fund read: a fundless online
// gift says so here too, in the profile's own word, with the fund its row is booked to in its sentence (`booked_fund_name`). `fund_id`
// stays the books' (the fund filter and a fund's lines still foot to its balance); `gift_fund_id` is the gift's.
"use strict";
const { LEDGER_FUND_ROWS, GIFT_FUND_ROWS, HOLDS } = require("../../shared/numbers/fundLines");
const GP = require("../../shared/numbers/giftPerson");   // SAFE-8: who a gift line names

// The words for a gift row whose gift names no fund, and the sentence beside them.
const NO_FUND_WORDS = require("../../shared/giftWords.js").NO_FUND_LABEL;   // FIX-90 item 4: the profile's own word
const noFundSentence = booked => `The gift names no fund, so it is counted in Finance's "Gifts with no fund" and Reports' "Unrestricted (no fund)".${booked ? ` Its row is booked to ${booked}, the organization's default fund.` : ""}`;

// GET /finance/transactions's rows. `year` a calendar year, or "all"/empty for every year.
async function transactionLines(query, orgId, { year, fund, account, donor } = {}) {
  const args = [orgId, orgId];
  let where = "";
  const y = parseInt(year, 10);
  if (y) { where += " AND ft.date >= ? AND ft.date <= ?"; args.push(`${y}-01-01`, `${y}-12-31`); }
  if (fund) { where += " AND l.fund_id = ?"; args.push(fund); }
  if (account) { where += " AND ft.account_id = ?"; args.push(account); }
  if (donor) { where += " AND ft.donor_id = ?"; args.push(donor); }
  const rows = await query(
    `SELECT ft.id, ft.org_id, ft.date, ft.description, ${GP.PERSON_NAME("ed", "ft.vendor_donor")} AS vendor_donor, l.amount, ft.type, ft.account_id,
            l.fund_id, CASE WHEN g.id IS NOT NULL THEN gf.fund_id ELSE l.fund_id END AS gift_fund_id,
            (g.id IS NOT NULL) AS is_gift_row, bf.name AS booked_fund_name,
            ft.notes, ft.receipt_url, ft.created_at, ft.is_sample, ${GP.PERSON_ID("ed", "ft.donor_id")} AS donor_id, ft.source, ft.gift_id, ft.grant_id,
            ft.created_by, ft.created_by_name,
            a.code AS account_code, a.name AS account_name, a.type AS account_type,
            f.name AS fund_name, f.restricted AS fund_restricted,
            ft.amount AS row_amount,
            CASE WHEN ft.gift_id IS NULL THEN 1 ELSE GREATEST(1, (SELECT COUNT(*) FROM gift_fund_lines gl WHERE gl.gift_id = COALESCE(g.refund_of, ft.gift_id) AND gl.org_id IS NOT DISTINCT FROM ft.org_id))::int END AS split_lines
       FROM ${LEDGER_FUND_ROWS("?")} l
       JOIN fin_transactions ft ON ft.id = l.id AND ft.org_id = l.org_id
       LEFT JOIN accounts a ON a.id = ft.account_id
       LEFT JOIN donors ed ON ed.id = ft.donor_id AND ed.org_id = ft.org_id   -- SAFE-8: an erased person's line is an anonymous gift
       LEFT JOIN gifts g ON g.id = ft.gift_id AND g.org_id = ft.org_id
       LEFT JOIN ${GIFT_FUND_ROWS("g")} gf ON gf.gift_id = g.id AND (gf.fund_id IS NOT DISTINCT FROM l.fund_id
            OR NOT EXISTS (SELECT 1 FROM gift_fund_lines gl2 WHERE gl2.gift_id = ${HOLDS("g")} AND gl2.org_id IS NOT DISTINCT FROM g.org_id))
       LEFT JOIN fin_funds f ON f.id = (CASE WHEN g.id IS NOT NULL THEN gf.fund_id ELSE l.fund_id END)
       LEFT JOIN fin_funds bf ON bf.id = l.fund_id
      WHERE ft.org_id = l.org_id${where}
      ORDER BY ft.date DESC NULLS LAST, ft.created_at DESC, ft.id, l.amount DESC, l.fund_id`, args);
  for (const r of rows) {
    if (r.is_gift_row && !r.gift_fund_id) Object.assign(r, { fund_words: NO_FUND_WORDS, fund_sentence: noFundSentence(r.booked_fund_name) });
    delete r.is_gift_row;
  }
  return rows;
}

module.exports = { transactionLines, NO_FUND_WORDS };
