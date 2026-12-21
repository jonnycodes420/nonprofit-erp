// COUNTS-1 · GET /donors/counts IN ONE NARROW PASS.
//
// How many people, and the three lapse counts the screens show (the Donors
// header, Re-engage's badge, Home): total, lapsed, lapsing, reengage. The
// rules are unchanged and are not written here: lapsed and lapsing are
// shared/numbers/lapse.js's (lapsedSql, lapsingSql), Re-engage is its
// reengageSql, and "has given" is donorStatus.statusSql's (a positive,
// non-credit gift dated on or before the org's today, on a live person).
//
// Why it is its own query. The route used to materialise the whole of
// statusSql (level, lifecycle, retained, first gift, pledge overdue, pledge
// held: a dozen aggregates over every gift, sorted to disk on a 25,000-person
// org) to read two of its columns. LOAD-1's load run had it at 17.6 s p95.
// These counts need one thing per giver: the latest positive gift, on file or
// imported (statusSql's LAST). The giving unit's linked people and pledges are
// read once for the org (lapse.js unitSetsSql), not once per person. And statusSql's lifecycle is 'lapsed' exactly
// when lapsedSql holds on that date: lapsed means the unit's last gift is on
// or before the day before the 12-month window, so the person has no gift in
// the window (statusSql's w0 is false) and the CASE falls through to its
// lapsed branch. The numbers are byte-identical (tests/lib/counts1Perf.js
// checks them against the rows).
"use strict";
const { query } = require("../../db");
const DS = require("./donorStatus");
const L = require("../../shared/numbers/lapse");
const { NOT_CREDIT } = require("../money/creditTypes");
const GS = require("../money/giftSummary");

// POLISH-13 item 1 (W-1126-Donors-09): the people these counts are of are Everyone, by the one
// rule (shared/numbers/everyone.js EVERYONE: not in the trash, not erased, not archived), so the
// Directory's total, Home's and Re-engage's badge count the same people. TRUTH-2: never an erased one.
const SET = `donors.org_id = ? AND ${require("../../shared/numbers/everyone").EVERYONE("donors")}`;

function countsSql(orgId, today, visible, summary = false) {
  const v = visible && visible.sql ? visible : { sql: "", args: [] };   // ACCESS-2: a portfolio's people
  // statusSql's LAST, for its rows only: people with a positive gift on file.
  const LAST = "GREATEST(a.last_date, a.imp_last)";
  // The giving unit (linked people, pledges) read once for the org, set-wise.
  const U = L.unitSetsSql(orgId, today);
  const lapsed = L.lapsedSql(LAST, today, "a.donor_id", { linkedLast: "ua.linked_last", held: "ua.held" });
  // SCALE-6: and the stored on-time date joined beside each giver (lapse.js ON_TIME_JOINED), not read per giver.
  const lapsing = L.lapsingSql(LAST, today, "a.donor_id", { linkedLast: "ua.linked_last", held: "ua.held", through: L.ON_TIME_JOINED("crr", "cds") });
  const re = L.reengageSql("donors", today, { linkedLast: "ud.linked_last", held: "ud.held" });
  // Only a person whose OWN last gift is on or before the bound can be lapsed
  // or lapsing: the unit's last gift is never earlier than their own (lapse.js
  // unitLast is the later of the two). The CASE asks lapse.js's per-person
  // reads (the linked people, the pledges, the rhythm) only of them, and a
  // recent giver is answered from the date alone. The rule is lapse.js's.
  const b = require("../../shared/numbers/lapseRule").bounds(today);
  const own = (expr) => `CASE WHEN (${expr})::date <= ?::date THEN`;
  const sql = `
    WITH ${U.with},
    a AS MATERIALIZED (
      -- LOAD-2: each person's last gift first, off the index in person order, then the person; the days in byte order.
      -- The person is joined by id inside the org, so the planner knows how many there are and reads the rhythm and the
      -- scores as sets; joined on both columns it expected 232 people, and looked 24,374 up one at a time.
      SELECT x.donor_id, x.org_id, x.last_date, LEFT(NULLIF(d.imported_last_gift_date, ''), 10) AS imp_last
        FROM ${summary ? `(SELECT * FROM ${GS.KEPT_LAST_SET} y WHERE y.last_date IS NOT NULL)` : `(SELECT g.donor_id, g.org_id, MAX(LEFT(g.date, 10) COLLATE "C") AS last_date
                FROM gifts g WHERE g.org_id = ? AND ${require("../../shared/numbers/money").KEPT("g")} AND LEFT(g.date, 10) COLLATE "C" <= ? AND ${NOT_CREDIT("g")}
               GROUP BY g.org_id, g.donor_id)`} x
        JOIN donors d ON d.id = x.donor_id AND d.org_id = ? AND d.deleted_at IS NULL),
    s AS MATERIALIZED (
      SELECT a.donor_id,
             ${own(LAST)} COALESCE(${lapsed.sql}, false) ELSE false END AS lapsed,
             ${own(LAST)} COALESCE(${lapsing.sql}, false) ELSE false END AS lapsing
        FROM a LEFT JOIN unit ua ON ua.donor_id = a.donor_id
        LEFT JOIN donor_rhythm crr ON crr.org_id = a.org_id AND crr.donor_id = a.donor_id
        LEFT JOIN donor_scores cds ON cds.org_id = a.org_id AND cds.donor_id = a.donor_id)
    SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE s.lapsed)::int AS lapsed,
      COUNT(*) FILTER (WHERE s.lapsing)::int AS lapsing,
      COUNT(*) FILTER (WHERE ${own(L.LAST_ON_RECORD("donors"))} ${re.sql} ELSE false END)::int AS reengage
    FROM donors LEFT JOIN s ON s.donor_id = donors.id LEFT JOIN unit ud ON ud.donor_id = donors.id WHERE ${SET}${v.sql}`;
  // SPEED-6: from the summary, each person's last kept gift is the same day (giftSummary.js KEPT_LAST_SET: today x3, the org).
  return { sql, args: [...U.args, ...(summary ? [today, today, today, orgId] : [orgId, today]), orgId, b.lapsedOnOrBefore, ...lapsed.args, b.lapsingOnOrBefore, ...lapsing.args, b.lapsedOnOrBefore, ...re.args, orgId, ...v.args] };
}

// FLOWS-19 item 5: WHO Re-engage holds, by the very condition its count reads above (lapse.js
// reengageSql, its badge's `own` bound), with each person's unit last gift (lapse.js unitLast), so
// a change in the count can name who moved and why (server/donors/reengageChange.js).
function reengageRowsSql(orgId, today, visible) {
  const v = visible && visible.sql ? visible : { sql: "", args: [] };
  const U = L.unitSetsSql(orgId, today);
  const re = L.reengageSql("donors", today, { linkedLast: "ud.linked_last", held: "ud.held" });
  const b = require("../../shared/numbers/lapseRule").bounds(today);
  const own = L.LAST_ON_RECORD("donors");
  const sql = `
    WITH ${U.with}
    SELECT donors.id, donors.name, LEFT((CASE WHEN (${own}) IS NULL THEN NULL ELSE GREATEST((${own})::date, ud.linked_last::date) END)::text, 10) AS last
      FROM donors LEFT JOIN unit ud ON ud.donor_id = donors.id
     WHERE ${SET}${v.sql} AND (CASE WHEN (${own})::date <= ?::date THEN ${re.sql} ELSE false END)`;
  return { sql, args: [...U.args, orgId, ...v.args, b.lapsedOnOrBefore, ...re.args] };
}

// SPEED-5: every table countsSql reads (its FROMs and JOINs, and the org's own row for today). The stored answer is kept
// until one of these changes; a table this query gains belongs here too (tests/counts1.test.js holds the two together).
const READS = ["orgs", "gifts", "donor_gift_summary", "donors.people", "pledges", "pledge_installments", "donor_relationships", "donor_rhythm", "donor_scores"];

async function peopleCounts(orgId, visible) {
  const today = await DS.todayFor(orgId);
  const { sql, args } = countsSql(orgId, today, visible, await GS.ready(orgId));
  const [r] = await query(sql, args);
  return r;
}

module.exports = { READS, peopleCounts, countsSql, reengageRowsSql };
