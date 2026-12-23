// shared/numbers/bunt.js · TRUTH-2. LYBUNT AND SYBUNT, ONE RULE.
//
// LYBUNT: a person who gave in the prior year and has given nothing in this
// one. SYBUNT: a person who gave in some year before the prior year and has
// given nothing in the prior year or this one (FIX-67 item 1: it used to hold
// every LYBUNT person too, while its definition said "not last year or this";
// the two lists are now apart, and nobody is on both). "Gave" is a GIFT (money.js GIFT: hard credit, above
// zero): a $0 row, a refund or a soft credit is not giving, so it neither puts
// a person on the list nor takes them off it. The person is live (not
// deleted), not a sample row, and not erased (an erased person counts nowhere,
// TRUTH-2 item 5).
//
// Walk A (5 Nov) found two rules: the report's header (figureSources `bunt`)
// read amount > 0, and the report's rows and the group page
// (handlers.buntPredicate) read any row. One person with a $0 gift this year
// was in the header (310, $428,081) and not in the list or the group (309,
// $425,422); SYBUNT was 555 against 554 the same way.
"use strict";
const { GIFT, KEPT, MONEY } = require("./money");

const gave = (a, span) => `EXISTS (SELECT 1 FROM gifts bg WHERE bg.org_id = ${a}.org_id AND bg.donor_id = ${a}.id AND ${GIFT("bg")} AND ${span})`;
// REPORTS-7: "gave between two days" (args: from, to), the half of LYBUNT the report builder's
// words "gave last year" and "not this year" are made of, so the sentence and this rule are one.
const gaveBetween = (a = "d") => gave(a, "bg.date >= ? AND bg.date <= ?");

// SQL for person alias `a` and its args, in order. kind lybunt | sybunt; cur
// and prior are { from, to }, prior the year before cur.
function buntSql(kind, cur, prior, a = "d") {
  if (kind !== "lybunt" && kind !== "sybunt") throw new Error("kind is lybunt or sybunt");
  const span = gaveBetween(a);
  if (kind === "lybunt") {
    return {
      sql: `(${a}.erased_at IS NULL AND ${a}.is_sample IS NOT TRUE AND ${span} AND NOT ${span})`,
      args: [prior.from, prior.to, cur.from, cur.to],
    };
  }
  return {
    sql: `(${a}.erased_at IS NULL AND ${a}.is_sample IS NOT TRUE AND ${gave(a, "bg.date < ?")} AND NOT ${span} AND NOT ${span})`,
    args: [prior.from, prior.from, prior.to, cur.from, cur.to],
  };
}

// MOPUP-3 · LYBUNT, SET-WISE. The rule above as a predicate is a semi-join
// over the prior year's gifts and an anti-join over this year's; Postgres built
// the prior year's hash once in each parallel worker, and the report ran it
// three times (the rows, the count, the money at stake), each row then reading
// its last year twice more (givingBetween.LAST_YEAR_JOIN / LAST_YEAR_SUM). On
// the nightly load test /reports/lybunt was 1,735 ms p95 (bar 1.5 s).
//
// The same rule in one pass over the two years' gifts, one row per person:
// MONEY rows (money.js), "gave" = KEPT, so a GIFT exactly (LYBUNT-1: it read
// amount > 0, so a gift refunded in full last year put a person on the report,
// and one this year took them off, while the Groups starter said otherwise).
// Each person's
// amount is LAST_YEAR_SUM's: someone on LYBUNT has a gift in the prior year and
// none since, so the last year they gave IS the prior year, and the sum is the
// prior year's MONEY rows (a refund in it counts, as there). That holds only
// when the prior year is the year givingBetween counts back from this one, so
// a caller checks `samePrior` and keeps the old form otherwise.
// Returns a derived table (donor_id, prior_sum) and its args, in order.
function lybuntSet(orgId, cur, prior) {
  return {
    sql: `(SELECT bg.donor_id, SUM(bg.amount) FILTER (WHERE bg.date COLLATE "C" >= ? AND bg.date COLLATE "C" <= ?) AS prior_sum
             FROM gifts bg
            WHERE bg.org_id = ? AND bg.date >= ? AND bg.date <= ? AND ${MONEY("bg")}
            GROUP BY bg.donor_id
           HAVING BOOL_OR(${KEPT("bg")} AND bg.date COLLATE "C" >= ? AND bg.date COLLATE "C" <= ?)
              AND NOT BOOL_OR(${KEPT("bg")} AND bg.date COLLATE "C" >= ? AND bg.date COLLATE "C" <= ?))`,
    args: [prior.from, prior.to, orgId, prior.from < cur.from ? prior.from : cur.from, prior.to > cur.to ? prior.to : cur.to,
           prior.from, prior.to, cur.from, cur.to],
  };
}

// LOAD-2 · SYBUNT, SET-WISE. The predicate form asks each of the org's people for their gifts before this year, their
// gifts in it, their last gift, the year it fell in and that year's sum: five reads a person, run twice (the list and the
// count) after every gift, 133 s of the database's seven minutes on the nightly load. The same rule in one read of the
// org's gifts, in the order of the index by person: who gave before this year and not in it, the day of their last gift
// before it, and their gifts' days and amounts. The year that day falls in is one of the report's own
// (givingBetween.yearsBefore: its first day by width_bucket, its last day held to), and the amounts on its days are
// added up. A last gift on no listed year's days has no year and so no amount, as LAST_YEAR_JOIN has it.
// Days are ISO text, so byte order (COLLATE "C") is their order; the database's own collation compares the
// same days the same way and took two thirds of this read's time.
// FIX-67 item 1: "before" is before the prior year, and a gift in the prior year takes a person off, as one in this
// year does (prior is the year before cur, { from, to }).
// Returns a derived table (donor_id, ly_sum, ly_from, ly_to) and its args, in order.
function sybuntSet(orgId, cur, prior) {
  if (!prior || !prior.from || !prior.to) throw new Error("sybuntSet reads the prior year too");
  const y = require("./givingBetween").yearsBefore(cur.from);
  const froms = y.froms.slice().reverse(), tos = y.tos.slice().reverse();   // oldest first, as width_bucket reads them
  const D = `bg.date COLLATE "C"`;
  return {
    sql: `(SELECT yr.donor_id, yr.f AS ly_from, yr.t AS ly_to,
                  (SELECT COALESCE(SUM(x.a), 0) FROM unnest(yr.days, yr.amounts) AS x(d, a) WHERE x.d COLLATE "C" >= yr.f AND x.d COLLATE "C" <= yr.t) AS ly_sum
             FROM (SELECT b.donor_id, b.days, b.amounts, CASE WHEN b.last <= b.tos[b.k] THEN b.froms[b.k] END AS f, CASE WHEN b.last <= b.tos[b.k] THEN b.tos[b.k] END AS t
                     FROM (SELECT p.*, width_bucket(p.last, c.froms) AS k, c.froms, c.tos
                             FROM (SELECT bg.donor_id, MAX(${D}) FILTER (WHERE bg.amount > 0 AND ${D} < ?) AS last,
                                          ARRAY_AGG(bg.date) AS days, ARRAY_AGG(bg.amount) AS amounts
                                     FROM gifts bg
                                    WHERE bg.org_id = ? AND ${D} <= ? AND ${MONEY("bg")}
                                    GROUP BY bg.donor_id
                                   HAVING BOOL_OR(${KEPT("bg")} AND ${D} < ?)
                                      AND NOT BOOL_OR(${KEPT("bg")} AND ${D} >= ? AND ${D} <= ?)
                                      AND NOT BOOL_OR(${KEPT("bg")} AND ${D} >= ? AND ${D} <= ?)) p
                             CROSS JOIN (SELECT ?::text[] AS froms, ?::text[] AS tos) c) b) yr)`,
    args: [cur.from, orgId, cur.to > cur.from ? cur.to : cur.from, prior.from, prior.from, prior.to, cur.from, cur.to, froms, tos],
  };
}

// The person filter that goes with it (the rule's live, not sample, not erased).
const LIVE_PERSON = (a = "d") => `${a}.erased_at IS NULL AND ${a}.is_sample IS NOT TRUE`;
// Whether the prior year is the one givingBetween.LAST_YEAR_* would name.
function samePrior(cur, prior) {
  const y = require("./givingBetween").yearsBefore(cur.from, 1);
  return y.froms[0] === prior.from && y.tos[0] === prior.to;
}

module.exports = { buntSql, gaveBetween, lybuntSet, sybuntSet, LIVE_PERSON, samePrior };
