// shared/numbers/totalsSaid.js · FIX-301. A TOTAL THAT A DONOR READS, WITH THE VALUE OF PROPERTY LEFT OUT.
//
// "Your gift of 40 shares of ACME means you have now given $5,000" gives the shares a value (docs/decisions/receipts-and-tax.md).
//   totalsSaid(query, orgId, donorId)  how a total that a donor reads leaves the value out: { life(cents, usd), year(y, cents, usd), between(from, to, cents, usd), unsure }
//                  "$20 in money and 1 gift of property", "1 gift of property", or usd(cents) for somebody who gave only money
"use strict";
const { IS_PROPERTY } = require("../../server/money/creditTypes");
const { MONEY_CENTS, GIFT } = require("./money");
const { AFTER_IMPORT } = require("./lifetime");

// A total less the property in it, and how many gifts of property it holds. The old system's total (lifetime.js) may or may not have
// counted property dated inside it. Unless the gifts on file add up to it, that can't be told, so it is `unsure` and life() says
// nothing: a figure could give the value away, or say less than the money they gave.
async function totalsSaid(query, orgId, donorId) {
  const OF = `(${IS_PROPERTY("g")} OR ${IS_PROPERTY("p")})`;
  const rows = await query(
    `SELECT LEFT(g.date, 10) AS day, (${AFTER_IMPORT("g", "d")}) IS TRUE AS since, ROUND(COALESCE(d.imported_total, 0) * 100)::bigint AS stated,
            ${MONEY_CENTS("g")} AS c, ${MONEY_CENTS("g", OF)} AS property, COUNT(*) FILTER (WHERE ${IS_PROPERTY("g")} AND ${GIFT("g")})::int AS n
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id LEFT JOIN gifts p ON p.org_id = g.org_id AND p.id = g.refund_of
      WHERE g.org_id = ? AND g.donor_id = ? GROUP BY 1, 2, 3`, [orgId, donorId]);
  const add = (list, k) => list.reduce((n, r) => n + Number(r[k]), 0), old = rows.filter(r => !r.since);
  const inOld = add(old, "property"), unsure = inOld !== 0 && Number(rows[0].stated) !== add(old, "c");
  const say = (cents, n, usd) => { const of = `${n} ${n === 1 ? "gift" : "gifts"} of property`; return !n ? (cents > 0 ? usd(cents) : "") : cents > 0 ? `${usd(cents)} in money and ${of}` : of; };
  const between = (from, to, cents, usd) => { const of = rows.filter(r => r.day && r.day >= from && r.day <= to); return say(cents - add(of, "property"), add(of, "n"), usd); };
  return { unsure, life: (cents, usd) => (unsure ? "" : say(cents - add(rows, "property"), add(rows, "n"), usd)),
    year: (y, cents, usd) => between(`${y}-01-01`, `${y}-12-31`, cents, usd), between };
}

module.exports = { totalsSaid };
