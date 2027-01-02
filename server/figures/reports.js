// server/figures/reports.js · HOUSE-1 item 4. THE REPORTS FIGURE SOURCES.
//
// figureSources.js (FIX-2 A, "every number opens") split by domain, moved
// VERBATIM: each piece below is marked "// SPLIT-2 figureSources.js piece N"
// and readSource("figureSources.js") (scripts/lib/readSource.js) lays the
// pieces back in N order, which is figureSources.js as it was. The lines
// outside the pieces only wire the files together.
"use strict";
const { LAST_DAY } = require("../../shared/numbers/notGivers");   // FIX-211: the last gift kept, never a refund's day
const { money, NMONEY, FIRST_GIFT_IN, RETENTION_WORDS, retentionOf, cohortRows, retentionBlank } = require("./engine");
const { retentionCounts, retentionFloorWhy } = require("../../shared/retentionWords.js");
// Each piece is [its place in the original order, its sources].
module.exports = [
[16, {
// SPLIT-2 figureSources.js piece 16
  // PARITY-1 Part C · RETENTION OVER ANY TWO WINDOWS. Of the people who gave
  // in the earlier window (from1 to to1), the share who gave again in the
  // later one (from0 to to0). The Fundraising dashboard asks it for the fiscal
  // year and for rolling 12 months; the calendar year stays `retention`.
  // "Gave" is a gift above zero, so a refund never counts as giving.
  "retention-window-prior": {
    label: "Gave in the earlier window",
    // REPORTS-4: measure=sum is the dollars those people gave (dollar
    // retention's denominator); firstYear=true keeps only people whose first
    // gift ever falls in the earlier window (first-year retention).
    measure: p => p.measure || "count",
    params: { from1: "date:required", to1: "date:required", measure: "measure", firstYear: "bool" },
    sentence: (p, dd) => `Everyone with a gift dated ${dd(p.from1)} to ${dd(p.to1)}${p.firstYear ? " that was their first gift ever" : ""}: the people retention is measured against.${p.measure === "sum" ? " The amount is what they gave in that window." : ""}`,
    sql: (orgId, p) => ({
      // NUMBERS-5: the people are those with a gift in the window (money above
      // zero); their amount is the window's money, a refund taken off.
      sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, LEFT(${LAST_DAY("g")},10) AS date, ROUND(${NMONEY.MONEY_SUM("g")}::numeric, 2) AS amount,
                   'Given in the earlier window' AS detail
              FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE g.org_id = ? AND ${NMONEY.LIVE("d")} AND ${NMONEY.MONEY("g")} AND LEFT(g.date,10) >= ? AND LEFT(g.date,10) <= ?
               ${p.firstYear ? FIRST_GIFT_IN("?", "?") : ""}
             GROUP BY d.id, d.name HAVING bool_or(${NMONEY.GIFT("g")})`,
      args: [orgId, p.from1, p.to1, ...(p.firstYear ? [p.from1, p.to1] : [])],
      order: "amount DESC, id",
    }),
  },
  "retention-window-kept": {
    label: "Gave in both windows",
    measure: p => p.measure || "count",
    params: { from1: "date:required", to1: "date:required", from0: "date:required", to0: "date:required", measure: "measure", firstYear: "bool" },
    sentence: (p, dd) => `Everyone with a gift dated ${dd(p.from1)} to ${dd(p.to1)} who gave again ${dd(p.from0)} to ${dd(p.to0)}. The amount is what they gave in the later window.`,
    sql: (orgId, p) => ({
      sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, LEFT(${LAST_DAY("g")},10) AS date, ROUND(${NMONEY.MONEY_SUM("g")}::numeric, 2) AS amount,
                   'Given in the later window' AS detail
              FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE g.org_id = ? AND ${NMONEY.LIVE("d")} AND ${NMONEY.MONEY("g")} AND LEFT(g.date,10) >= ? AND LEFT(g.date,10) <= ?
               AND EXISTS (SELECT 1 FROM gifts g1 WHERE g1.org_id = g.org_id AND g1.donor_id = g.donor_id AND ${NMONEY.GIFT("g1")}
                             AND LEFT(g1.date,10) >= ? AND LEFT(g1.date,10) <= ?)
               ${p.firstYear ? FIRST_GIFT_IN("?", "?") : ""}
             GROUP BY d.id, d.name HAVING bool_or(${NMONEY.GIFT("g")})`,
      args: [orgId, p.from0, p.to0, p.from1, p.to1, ...(p.firstYear ? [p.from1, p.to1] : [])],
      order: "amount DESC, id",
    }),
  },
// SPLIT-2 end
}],
[36, {
// SPLIT-2 figureSources.js piece 36
  "retention-retained": {
    label: "Gave last year and again this year",
    measure: () => "count",
    params: {},
    sentence: () => "Everyone who gave last fiscal year (your organization's own year) and has given again this fiscal year. A refund is not a gift.",
    js: async (orgId, p, deps) => {
      const r = await retentionOf(orgId, deps);
      return cohortRows(orgId, [...r.thisYearDonorIds].filter(id => r.prevYearDonorIds.has(id)), `Gave in ${r.period.prevLabel} and ${r.period.label}`);
    },
  },
  "retention-prior": {
    label: "Gave last year",
    measure: () => "count",
    params: {},
    sentence: () => "Everyone who gave last fiscal year (your organization's own year): the people retention is measured against.",
    js: async (orgId, p, deps) => {
      const r = await retentionOf(orgId, deps);
      return cohortRows(orgId, [...r.prevYearDonorIds], `Gave in ${r.period.prevLabel}`);
    },
  },
// SPLIT-2 end
}],
[41, {
// SPLIT-2 figureSources.js piece 41
  retention: {
    label: "Retention",
    ratio: "share",
    params: {},
    sentence: () => RETENTION_WORDS,
    parts: () => [
      { role: "numerator", label: "Gave again this year", key: "retention-retained", params: {} },
      { role: "denominator", label: "Gave last year", key: "retention-prior", params: {} },
    ],
    blank: async (orgId, p, deps, parts, dd) => {
      const r = await retentionOf(orgId, deps);
      if (!r.thinData && r.retentionRate != null) return null;
      // FIX-324: under the floor the counts exist, so they are said, as Home says them (shared/retentionWords.js).
      const counts = retentionCounts({ kept: r.retained, prior: r.prevYearCount, label: r.period.label, prevLabel: r.period.prevLabel });
      return counts ? `${counts} ${retentionFloorWhy(r.prevYearCount, (r.floor && r.floor.minPriorYearDonors) || undefined)}` : retentionBlank(orgId, r, dd, deps);
    },
    blankWords: async (orgId, deps) => {
      const r = await retentionOf(orgId, deps);
      return Number(r.prevYearCount) > 0 ? `${Number(r.retained).toLocaleString("en-US")} of ${Number(r.prevYearCount).toLocaleString("en-US")} gave again` : null;
    },
  },
  "retention-window": {
    label: "Retention",
    ratio: "share",
    params: { from1: "date:required", to1: "date:required", from0: "date:required", to0: "date:required" },
    sentence: (p, dd) => `Of the people who gave ${dd(p.from1)} to ${dd(p.to1)}, the share who gave again ${dd(p.from0)} to ${dd(p.to0)}.`,
    parts: p => [
      { role: "numerator", label: "Gave again", key: "retention-window-kept", params: p },
      { role: "denominator", label: "Gave in the earlier window", key: "retention-window-prior", params: { from1: p.from1, to1: p.to1 } },
    ],
  },
  // REPORTS-4 · dollar retention: what last year's givers gave again this
  // year, against what they gave last year.
  "retention-dollars": {
    label: "Dollars retained",
    ratio: "share",
    params: { from1: "date:required", to1: "date:required", from0: "date:required", to0: "date:required" },
    sentence: (p, dd) => `What the people who gave ${dd(p.from1)} to ${dd(p.to1)} gave again ${dd(p.from0)} to ${dd(p.to0)}, as a share of what they gave the first time.`,
    parts: p => [
      { role: "numerator", label: "Given again", key: "retention-window-kept", params: { ...p, measure: "sum" } },
      { role: "denominator", label: "Given in the earlier window", key: "retention-window-prior", params: { from1: p.from1, to1: p.to1, measure: "sum" } },
    ],
  },
  // REPORTS-4 · first-year retention: of the people whose first gift ever was
  // in the earlier window, the share who gave again.
  "retention-first": {
    label: "First-year retention",
    ratio: "share",
    params: { from1: "date:required", to1: "date:required", from0: "date:required", to0: "date:required" },
    sentence: (p, dd) => `Of the people whose first gift ever was dated ${dd(p.from1)} to ${dd(p.to1)}, the share who gave again ${dd(p.from0)} to ${dd(p.to0)}.`,
    parts: p => [
      { role: "numerator", label: "Came back", key: "retention-window-kept", params: { ...p, firstYear: true } },
      { role: "denominator", label: "Gave for the first time", key: "retention-window-prior", params: { from1: p.from1, to1: p.to1, firstYear: true } },
    ],
  },
// SPLIT-2 end
}],
];
