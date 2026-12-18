// shared/numbers/unpostedGifts.js · FIX-66 item 1. EVERY GIFT THAT COUNTS IS IN ITS MONTH, POSTED OR NOT.
//
// Jarvis, 18 Dec: Finance's Overview read $2,502,923.36 for December and its Monthly Breakdown $2,502,913.36. A $10
// gift's posting had been undone: the ledger dropped it and the gift totals kept it, so the two read different rows.
// Now the Monthly Breakdown and the revenue cards count every gift that counts (countsInTotals.js, through money.js
// MONEY and LIVE) in its month: the ledger's lines, plus the counted gifts the ledger does not carry yet (waiting to
// post, or posted and then undone), named on the month so nothing is hidden. The books' own figures (cash on hand, a
// fund's balance) stay the ledger's.
"use strict";
const { MONEY, LIVE } = require("./money");
const { POSTED } = require("./ledgerStatus");

// SQL: gift `g` of person `d` counts and the ledger does not carry it.
const UNPOSTED = (g = "g", d = "d") => `(${LIVE(d)} AND ${MONEY(g)} AND NOT ${POSTED(g)})`;

// The counted gifts the ledger does not carry, dated from `from` to `to` (inclusive), by day: one read for every span a
// screen needs (FIX-66: three reads of this on 30,000 people doubled /finance/summary). `byMonth(days, from, to)` slices it.
async function unpostedByDay(query, orgId, from, to) {
  const rows = await query(
    `SELECT LEFT(g.date, 10) AS day, COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS cents
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = ? AND ${UNPOSTED("g", "d")} AND LEFT(g.date, 10) >= ? AND LEFT(g.date, 10) <= ?
      GROUP BY 1`, [orgId, from, to]);
  return rows.map(r => [r.day, Number(r.cents) || 0]);
}
// Map of 'YYYY-MM' to cents, of the days from `from` to `to`.
function byMonth(days, from, to) {
  const m = new Map();
  for (const [day, c] of days) if (day >= from && day <= to) m.set(day.slice(0, 7), (m.get(day.slice(0, 7)) || 0) + c);
  return m;
}
async function unpostedByMonth(query, orgId, from, to) { return byMonth(await unpostedByDay(query, orgId, from, to), from, to); }
const totalOf = m => [...m.values()].reduce((a, c) => a + c, 0);

const SENTENCE = "Gifts that count and are not on the books yet (waiting to post, or a posting that was undone). They are in their month's income here; Cash on hand and fund balances are the books' and leave them out until they post.";

module.exports = { UNPOSTED, unpostedByDay, byMonth, unpostedByMonth, totalOf, SENTENCE };
