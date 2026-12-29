// shared/numbers/givingMoves.js · AGENT-6 item 4. WHY GIVING CHANGED, PERSON BY PERSON.
//
// "Why is giving down this year?" is six groups of people, and their dollars add up to the whole difference: who gave in
// the earlier stretch and not in this one, who gave less, who gave the same or more, who gave for the first time, who came
// back, and (FIX-211) who gave in neither and had an earlier gift refunded. A refund is not a gift: whether somebody gave in a
// stretch is read from the gifts they kept there, and the refund still comes off their dollars. Each person is in one group, at what they gave in this stretch less what they gave in the earlier one, so the six
// foot to "Ahead of or behind last year" (figure giving-difference) to the cent. The gifts are the `gifts` source's own
// rows (money.js MONEY); first gift ever is firstGift.js. The figure source is server/reports/movesSource.js.
"use strict";
const { MONEY, KEPT, LIVE } = require("./money");
const { FIRST_DATE } = require("./firstGift");

const MOVES = {
  stopped: { label: "Gave last year, nothing yet this year", where: "x.n_prev > 0 AND x.n_cur = 0", says: "gave in the earlier stretch and nothing in this one" },
  less: { label: "Gave both years, less this year", where: "x.n_prev > 0 AND x.n_cur > 0 AND x.cur < x.prev", says: "gave in both and gave less in this one" },
  more: { label: "Gave both years, the same or more this year", where: "x.n_prev > 0 AND x.n_cur > 0 AND x.cur >= x.prev", says: "gave in both and gave the same or more in this one" },
  first: { label: "First gift ever this year", where: "x.n_prev = 0 AND x.n_cur > 0 AND x.first_on >= x.from_day", says: "gave for the first time ever in this stretch" },
  back: { label: "Gave before, not last year, and came back", where: "x.n_prev = 0 AND x.n_cur > 0 AND (x.first_on < x.from_day OR x.first_on IS NULL)", says: "gave in this one and not the earlier one, and had given before" },
  refunded: { label: "Gave in neither, and earlier gifts were refunded", where: "x.n_prev = 0 AND x.n_cur = 0 AND x.cur <> x.prev", says: "gave nothing they kept in either, and had a gift refunded" },
};

const SAID = c => `CASE WHEN ${c} < 0 THEN '-' ELSE '' END || TO_CHAR(ABS(${c}), 'FM$999,999,990.00')`;
// { sql, args, order } for one group; `p`: { kind, from, to, prevFrom, prevTo }.
function givingMovesSql(orgId, p) {
  const span = "g.date >= ? AND g.date <= ?";
  return {
    sql: `SELECT x.id, 'person' AS type, x.id AS donor_id, x.name, x.last_on AS date, ROUND((x.cur - x.prev)::numeric, 2) AS amount,
                 ${SAID("x.cur")} || ' this time, ' || ${SAID("x.prev")} || ' before' AS detail
            FROM (SELECT d.id, d.name, ?::text AS from_day, ${FIRST_DATE("d")} AS first_on, COALESCE(MAX(g.date) FILTER (WHERE ${KEPT("g")}), MAX(g.date)) AS last_on,
                         COALESCE(SUM(g.amount) FILTER (WHERE ${span}), 0) AS cur, COALESCE(SUM(g.amount) FILTER (WHERE ${span}), 0) AS prev,
                         COUNT(*) FILTER (WHERE ${KEPT("g")} AND ${span}) AS n_cur, COUNT(*) FILTER (WHERE ${KEPT("g")} AND ${span}) AS n_prev
                    FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                   WHERE g.org_id = ? AND ${LIVE("d")} AND ${MONEY("g")} AND ((${span}) OR (${span}))
                   GROUP BY d.id, d.name, d.org_id) x
           WHERE ${MOVES[p.kind].where}`,
    args: [p.from, p.from, p.to, p.prevFrom, p.prevTo, p.from, p.to, p.prevFrom, p.prevTo, orgId, p.from, p.to, p.prevFrom, p.prevTo],
    order: p.kind === "stopped" || p.kind === "less" || p.kind === "refunded" ? "amount ASC, id" : "amount DESC, id",
  };
}
module.exports = { MOVES, givingMovesSql };
