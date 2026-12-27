// giftSummarySql.js · SPEED-6. THE SQL THAT ADDS UP ONE PERSON'S GIFTS FOR donor_gift_summary, AND READS IT BACK.
//
// Built from the counting rules' own text (countsInTotals.js COUNTS_ROW, money.js GIFT / KEPT / MONEY, giftCheck.js
// CONFIRMED, creditTypes.js NOT_CREDIT), so a rule that changes changes the summary with it. Used by the gifts triggers
// (server/db/ddl/builds/2026-12-20-speed6.js, which boot replaces each time), the nightly recount and the readers
// (server/money/giftSummary.js). A stored figure is read only while its day holds (VALID); past it, the gifts are asked.
"use strict";
const CT = require("./countsInTotals");
const { MONEY, KEPT, GIFT } = require("./money");
const { CONFIRMED } = require("./giftCheck");
const { NOT_CREDIT } = require("../../server/money/creditTypes");
const { orgTzSql, orgTodaySql } = require("./orgTime");
const { storedCentsOr0 } = require("../../server/money/cents");

// The recompute, for the people (k.o, k.d) with their org's today k.t. Exported for the nightly check, which compares it
// with what is stored, row for row (giftSummary.js).
const AGGREGATE = `
  SELECT k.o AS org_id, k.d AS donor_id, k.t AS as_of,
         COALESCE(SUM(g.amount) FILTER (WHERE ${CT.COUNTS_ROW("g", "k.t")}), 0) AS money,
         COUNT(g.id) FILTER (WHERE ${GIFT("g", "k.t")})::int AS gift_count,
         MIN(${CT.RECEIVED_ON("g")}) FILTER (WHERE ${NOT_CREDIT("g")} AND ${CONFIRMED("g")} AND ${CT.RECEIVED_ON("g")} > k.t) AS money_next,
         MAX(LEFT(g.date, 10) COLLATE "C") FILTER (WHERE ${KEPT("g")} AND ${NOT_CREDIT("g")} AND LEFT(g.date, 10) COLLATE "C" <= k.t) AS kept_last,
         MIN(LEFT(g.date, 10) COLLATE "C") FILTER (WHERE ${KEPT("g")} AND ${NOT_CREDIT("g")} AND LEFT(g.date, 10) COLLATE "C" > k.t) AS kept_next
    FROM k LEFT JOIN gifts g ON g.org_id = k.o AND g.donor_id = k.d
   GROUP BY k.o, k.d, k.t`;
const KEYS = (orgs, donors) => `SELECT DISTINCT u.o, u.d, to_char(${orgTodaySql(orgTzSql("u.o"))}, 'YYYY-MM-DD') COLLATE "C" AS t
    FROM unnest(${orgs}, ${donors}) AS u(o, d) WHERE u.o IS NOT NULL AND u.d IS NOT NULL`;

// The org's today, as text, from the org id in a placeholder.
const ORG_TODAY_OF = `(SELECT to_char(${orgTodaySql(orgTzSql("?"))}, 'YYYY-MM-DD'))`;
// A stored figure holds on day `t` when it was added up on or before `t` and nothing on file changes it by `t`.
const VALID = (s, next, t) => `(${s}.as_of <= ${t} AND (${s}.${next} IS NULL OR ${s}.${next} > ${t}))`;

// lifetime.js LIFETIME_SET from the summary. Two placeholders: the org (its today), then the org. A person with no
// gift row has no summary row, exactly as they had no row in the GROUP BY. OFFSET 0 keeps it a set the planner joins
// whole (hashed): pulled up, it was probed once per person, 29,000 times (110 ms against 50).
// FIX-92: the last line adds no row. It is a floor under Postgres's guess of how many there are. Just after a large import
// the table's statistics are old, the guess is 1, and reading all 10,000 rows again for each of 10,000 people (4.7 s) was
// priced within 0.1% of the hashed join (20 ms), so either could be picked. From 1,000 rows up the hashed join always wins.
const LIFETIME_SET = `(SELECT s.donor_id,
      CASE WHEN ${VALID("s", "money_next", "td.t")} THEN s.money
           ELSE (SELECT SUM(lg.amount) FROM gifts lg WHERE lg.org_id = s.org_id AND lg.donor_id = s.donor_id AND ${MONEY("lg")}) END AS since
    FROM donor_gift_summary s CROSS JOIN (SELECT ${ORG_TODAY_OF} COLLATE "C" AS t) td WHERE s.org_id = ?
    UNION ALL SELECT NULL, NULL FROM generate_series(1, 3000) i WHERE i < 0 OFFSET 0)`;

// peopleCounts.js's per-person last kept gift (KEPT, not credit, its day on or before `today`). Placeholders: today,
// today, today, the org. Only people with such a gift, as the GROUP BY gave.
const KEPT_LAST_SET = `(SELECT s.donor_id, s.org_id,
      CASE WHEN ${VALID("s", "kept_next", "?::text COLLATE \"C\"")} THEN s.kept_last
           ELSE (SELECT MAX(LEFT(g.date, 10) COLLATE "C") FROM gifts g WHERE g.org_id = s.org_id AND g.donor_id = s.donor_id
                   AND ${KEPT("g")} AND LEFT(g.date, 10) COLLATE "C" <= ? AND ${NOT_CREDIT("g")}) END AS last_date
    FROM donor_gift_summary s WHERE s.org_id = ? OFFSET 0)`;

// giftCount.js averageCentsByPerson for the whole org, from the summary (Room to give's "usually gives"): Map id -> cents,
// only people with a counted gift. The same rounding: the money in cents, divided by the count.
async function averageCentsAll(q, orgId) {
  const rows = await q(`SELECT s.donor_id,
      CASE WHEN ${VALID("s", "money_next", "td.t")} THEN s.money::text
           ELSE (SELECT COALESCE(SUM(g.amount) FILTER (WHERE ${MONEY("g")}), 0)::text FROM gifts g WHERE g.org_id = s.org_id AND g.donor_id = s.donor_id) END AS money_dollars,
      CASE WHEN ${VALID("s", "money_next", "td.t")} THEN s.gift_count
           ELSE (SELECT COUNT(*) FILTER (WHERE ${GIFT("g")})::int FROM gifts g WHERE g.org_id = s.org_id AND g.donor_id = s.donor_id) END AS n
    FROM donor_gift_summary s CROSS JOIN (SELECT ${ORG_TODAY_OF} COLLATE "C" AS t) td WHERE s.org_id = ?`, [orgId, orgId]);
  return new Map(rows.filter(r => r.n > 0).map(r => [r.donor_id, Math.round(storedCentsOr0(r.money_dollars) / r.n)]));
}

module.exports = { AGGREGATE, KEYS, VALID, ORG_TODAY_OF, LIFETIME_SET, KEPT_LAST_SET, averageCentsAll };
