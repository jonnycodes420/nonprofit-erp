// shared/numbers/notGivers.js · FIX-211. THE MONEY OF PEOPLE A LIST OF WHO GAVE LEAVES OUT.
//
// A list of who gave leaves out somebody who kept no gift in those days (money.js KEPT), and rightly: they gave nothing.
// Their rows still move the days' total. A refund of an earlier gift comes off on its own day, and a gift refunded in full
// after the days ended was still money in them. So a list is not its total by itself; these are the two lines that close
// it, and the people behind each. A person (or a household) is on one line at most, by which way their rows moved the
// total: below zero is `refunds`, above is `returned`, and a gift taken back inside the same days is on neither.
"use strict";
const { KEPT, LIVE, GIFT } = require("./money");

const KINDS = {
  refunds: { net: "< 0", says: "kept no gift from those days and had an earlier gift refunded in them" },
  returned: { net: "> 0", says: "gave in those days and had it refunded in full later" },
};
const plural = (n, one) => `NULLIF(${n}, 0) || CASE WHEN ${n} = 1 THEN ' ${one}' ELSE ' ${one}s' END`;
const N_GIFTS = g => `COUNT(*) FILTER (WHERE ${GIFT(g)})`;
const N_BACK = g => `COUNT(*) FILTER (WHERE ${g}.refund_of IS NULL AND ${g}.refunded_in_full IS TRUE)`;
const N_REFUNDS = g => `COUNT(*) FILTER (WHERE ${g}.amount < 0)`;
// SQL: what a person's rows are, in words: "1 gift, 1 refund". A refund is never counted as a gift.
const GIFTS_AND_REFUNDS = g => `CONCAT_WS(', ', ${plural(N_GIFTS(g), "gift")},
                   NULLIF(${N_BACK(g)}, 0) || CASE WHEN ${N_BACK(g)} = 1 THEN ' gift' ELSE ' gifts' END || ' refunded in full', ${plural(N_REFUNDS(g), "refund")})`;
// SQL: the day a person's line shows: their last gift kept, or, with none, their last row.
const LAST_DAY = g => `COALESCE(MAX(${g}.date) FILTER (WHERE ${KEPT(g)}), MAX(${g}.date))`;

// Who a line is: a person, or with by=household the household (somebody in none is a line of their own). Needs `d`.
const UNIT = by => (by === "household"
  ? { id: "COALESCE(h.id, d.id)", name: "COALESCE(MAX(h.name), MIN(d.name))", donor: "COALESCE(MIN(d.id) FILTER (WHERE d.id = h.primary_donor_id), MIN(d.id))", home: "BOOL_OR(h.id IS NOT NULL)",
    join: "LEFT JOIN households h ON h.id = d.household_id AND h.org_id = d.org_id", group: "COALESCE(h.id, d.id)" }
  : { id: "d.id", name: "d.name", donor: "d.id", home: "false", join: "", group: "d.id, d.name" });

const sentence = (p, dd) => `Each ${p.by === "household" ? "household, or person in none," : "person"} who ${(KINDS[p.kind] || KINDS.refunds).says}, ${dd(p.from)} to ${dd(p.to)}${p.fund === "none" ? ", with no fund named" : p.fund ? ", in this fund" : ""}${p.campaign ? ", in this campaign" : ""}, with what that did to the total. They gave nothing that was kept, so they are not on the list of who gave.`;

// `where` is the caller's own filters, its binds after (org, from, to); `fundRows` cuts a split gift by fund (fundLines.js).
function notGiversSql(p, where, fundRows) {
  const u = UNIT(p.by), amt = fundRows ? "gf" : "g";
  return `SELECT ${u.id} AS id, 'person' AS type, ${u.donor} AS donor_id, ${u.name} AS name, MAX(g.date) AS date,
                 ROUND(SUM(${amt}.amount)::numeric, 2) AS amount, ${GIFTS_AND_REFUNDS("g")} AS detail, ${u.home} AS is_household,
                 ${p.kind === "refunds" ? N_REFUNDS("g") : N_BACK("g")}::int AS gifts_n
            FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
            ${u.join}
            ${fundRows ? `JOIN ${fundRows} gf ON gf.gift_id = g.id` : ""}
            LEFT JOIN fin_funds f ON f.id = ${amt}.fund_id AND f.org_id = g.org_id
           WHERE g.org_id = ? AND ${LIVE("d")} AND g.date >= ? AND g.date <= ?${where}
           GROUP BY ${u.group} HAVING COUNT(*) FILTER (WHERE ${KEPT("g")}) = 0 AND SUM(${amt}.amount) ${KINDS[p.kind].net}`;
}

module.exports = { KINDS, GIFTS_AND_REFUNDS, LAST_DAY, N_GIFTS, UNIT, sentence, notGiversSql };
