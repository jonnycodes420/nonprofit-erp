// tests/lib/numbers13Checks.js · NUMBERS-13. EVERY HEADLINE FOOTS TO THE ROWS IT OPENS.
//
//   · ledgerFoot   Finance → Transactions, this calendar year: the totals row (shared/numbers/ledgerTotals.js
//                  over GET /finance/transactions's rows) against a key worked out here by hand in SQL (money in,
//                  refunded, out), against the rows as each one reads (its sign and size, added), and, month by
//                  month, the ledger's gift lines against the month close export (/reports/bookkeeper) wherever
//                  every gift of that month is on the ledger. The fleet read +$58,415.70 under rows it added
//                  to +$58,540.70: each refund row drew "+-$15" while the total subtracted it.
//   · recurring    "How many recurring plans and how much a month": the Recurring page, the Monthly givers
//                  report, the dashboard tile, the Recurring dashboard and the Groups starter, each against a
//                  key by hand. (item 2)
"use strict";

async function numbers13Checks({ orgId, get, q, agree, diffs, skip, today }) {
  const year = String(today || "").slice(0, 4);

  if (!skip.has("ledgerFoot") && /^\d{4}$/.test(year)) {
    // THE KEY, by hand: the year's ledger rows, a deleted person's rows left out (TRASH-1), each kind added in cents.
    const [k] = await q(`
      SELECT COUNT(*)::int AS n,
             COALESCE(SUM(CASE WHEN ft.type <> 'expense' AND ft.amount > 0 THEN ROUND(ft.amount * 100) END), 0)::bigint AS in_c,
             COALESCE(SUM(CASE WHEN ft.type <> 'expense' AND ft.amount < 0 THEN -ROUND(ft.amount * 100) END), 0)::bigint AS ref_c,
             COALESCE(SUM(CASE WHEN ft.type = 'expense' THEN ROUND(ft.amount * 100) END), 0)::bigint AS out_c
        FROM fin_transactions ft
        LEFT JOIN gifts g ON g.id = ft.gift_id AND g.org_id = ft.org_id
        LEFT JOIN donors d ON d.org_id = ft.org_id AND d.id = COALESCE(g.donor_id, ft.donor_id)
       WHERE ft.org_id = $1 AND ft.date >= $2 AND ft.date <= $3 AND (d.id IS NULL OR d.deleted_at IS NULL)
         -- FIX-66: the line of a gift that does not count (nobody confirmed it, its person erased, or not received yet) is in no figure
         AND (g.id IS NULL OR ((g.amount_asked_at IS NULL OR g.amount_confirmed_at IS NOT NULL) AND (d.id IS NULL OR d.erased_at IS NULL)
              AND GREATEST(COALESCE(g.scheduled_on, ''), LEFT(COALESCE(g.date, ''), 10)) <= $4))`,
      [orgId, `${year}-01-01`, `${year}-12-31`, String(today).slice(0, 10)]);
    const rows = await get(`/finance/transactions?year=${year}`).catch(() => null);
    const LT = require("../../shared/numbers/ledgerTotals");
    const tot = Array.isArray(rows) ? LT.ledgerTotals(rows) : null;
    // the rows as each one reads: "+" adds, "−" takes away, by the row's own drawing
    let asRead = { in: 0, ref: 0, out: 0 };
    for (const r of rows || []) { const v = LT.lineView(r); if (v.sign === "+") asRead.in += v.cents; else if (v.kind === "refund") asRead.ref += v.cents; else asRead.out += v.cents; }
    const n = v => (v == null ? v : Number(v));
    agree(`numbers13 ledgerFoot ${year}: money in`, [["by hand (ledger rows above $0)", n(k.in_c)], ["the totals row", tot && tot.inCents], ["the rows' + lines, added", asRead.in]]);
    agree(`numbers13 ledgerFoot ${year}: refunded`, [["by hand (ledger rows below $0)", n(k.ref_c)], ["the totals row", tot && tot.refundedCents], ["the rows' refund lines, added", asRead.ref]]);
    agree(`numbers13 ledgerFoot ${year}: money out`, [["by hand (expenses)", n(k.out_c)], ["the totals row", tot && tot.outCents], ["the rows' − lines, added", asRead.out]]);
    // The screen's own drawing of each row is read in smoke-walk (moneyScreensSayNothingWrong), against this total.

    // THE MONTH CLOSE: per month to today, where every gift of the month has its ledger row.
    const months = [...new Set((rows || []).filter(r => r.gift_id).map(r => String(r.date).slice(0, 7)))].sort();
    for (const m of months.slice(-3)) {
      const last = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
      const from = `${m}-01`, to = `${m}-${String(last).padStart(2, "0")}`;
      const [off] = await q(`SELECT COUNT(*)::int AS n FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                               WHERE g.org_id = $1 AND d.deleted_at IS NULL AND g.date >= $2 AND g.date <= $3
                                 AND NOT EXISTS (SELECT 1 FROM fin_transactions ft WHERE ft.org_id = g.org_id AND ft.gift_id = g.id)`, [orgId, from, to]);
      if (off.n > 0) continue;   // a gift with no ledger row (an import's bulk path): the ledger cannot foot to it
      const bk = await get(`/reports/bookkeeper?from=${from}&to=${to}`).catch(() => null);
      const ledgerGift = (rows || []).filter(r => r.gift_id && String(r.date).slice(0, 7) === m)
        .reduce((s, r) => { const v = LT.lineView(r); return s + (v.sign === "+" ? v.cents : -v.cents); }, 0);
      agree(`numbers13 ledgerFoot ${m}: the month close export against the ledger's gift lines`,
        [["the ledger's gift lines (Transactions)", ledgerGift], ["the month close export", bk ? n(bk.totalCents) : undefined]]);
    }
  }

  if (!skip.has("recurring")) await require("./numbers13Recurring").recurringChecks({ orgId, get, q, agree, diffs, today });
}

module.exports = { numbers13Checks };
