// shared/numbers/moneyInMonths.js · FIX-88 item 4. MONEY IN, BY MONTH: TWELVE MONTHS TO THIS ONE.
//
// Finance's Overview draws these as bars; its Monthly Breakdown sets a month's income beside the same month here and says
// why when they differ (fundBridge.js monthlyBridges). Moved here from server/finance/overview.js so both read one answer:
// every gift that counts, on its own day, and the ledger rows marked Not a gift (INSIGHTS-1: they are money in too).
"use strict";
const { MONEY, LIVE } = require("./money");
const { LEDGER_FUND_ROWS } = require("./fundLines");
const { COUNTED } = require("./giftCount");

const monthEnd = m => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);

// `today` is the org's day. → twelve { month: 'YYYY-MM', cents, gifts }, oldest first; a month with nothing in it is a zero,
// never a gap: a chart that skips empty months makes a quiet year look like a busy one.
async function moneyInMonths(query, orgId, today) {
  const from = `${Number(today.slice(0, 4)) - 1}-${today.slice(5, 7)}-01`, to = monthEnd(today.slice(0, 7));
  const raw = await query(
    `SELECT substring(g.date from 1 for 7) AS month,
            COALESCE(SUM(ROUND(g.amount*100)),0)::bigint AS cents,
            -- TRUTH-6 (W-1107-Donors-21X): gifts by the one rule (giftCount.js), never every row; a split gift is one row.
            COUNT(*) FILTER (WHERE ${COUNTED("g")})::int AS n
       FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
      WHERE g.org_id=? AND ${LIVE("d")} AND g.date IS NOT NULL AND g.date <> ''
        AND g.date >= ? AND g.date <= ? AND ${MONEY("g")}
      GROUP BY 1
      UNION ALL
     SELECT substring(t.date from 1 for 7) AS month, COALESCE(SUM(ROUND(t.amount*100)),0)::bigint AS cents, 0 AS n   -- money in, never a gift
       FROM ${LEDGER_FUND_ROWS()} t
      WHERE t.source='not_a_gift' AND t.date IS NOT NULL AND t.date <> '' AND t.date >= ? AND t.date <= ?
      GROUP BY 1`, [orgId, from, to, orgId, orgId, from, to]);
  const out = [];
  for (let i = 11; i >= 0; i--) {
    const month = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - i, 1)).toISOString().slice(0, 7);
    const hits = raw.filter(r => r.month === month);
    out.push({ month, cents: hits.reduce((n, r) => n + Number(r.cents), 0), gifts: hits.reduce((n, r) => n + r.n, 0) });
  }
  return out;
}

module.exports = { moneyInMonths, monthEnd };
