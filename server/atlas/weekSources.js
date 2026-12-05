// server/atlas/weekSources.js · ATLAS-17 item 6. WHAT CHANGED THIS WEEK: THE TWO FIGURES NO SOURCE HAD.
//
// "What changed this week?" (weekChanges.js) answers by kind, each count opening its rows. Gifts and thank-yous
// already had sources (`gifts`, `thanks-marked`); these are the other two, merged into SOURCES by
// server/reports/sourceModules.js:
//   people-added   every person added in the days given (not deleted, not sample data), by the org's own day
//   imports-run    every import run in the days given, or (undone) every import undone in them
"use strict";

module.exports = () => {
  const { inOrgDays, orgDayOf } = require("../figures/engine");
  return {
    "people-added": {
      label: "People added",
      measure: () => "count",
      params: { from: "date:required", to: "date:required" },
      sentence: (p, dd) => `Every person, organization and contact added between ${dd(p.from)} and ${dd(p.to)}, by hand, by an import or by a giving page, who is still on file. Sample data is left out.`,
      sql: (orgId, p) => ({
        sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, ${orgDayOf("d.created_at", "d")} AS date, NULL::numeric AS amount, NULL::text AS detail
                FROM donors d
               WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.is_sample IS NOT TRUE AND ${inOrgDays("d.created_at", "d", "?", "?")}`,
        args: [orgId, p.from, p.to],
      }),
    },
    "imports-run": {
      label: "Imports",
      measure: () => "count",
      params: { from: "date:required", to: "date:required", undone: "bool" },
      sentence: (p, dd) => p.undone ? `Every import undone between ${dd(p.from)} and ${dd(p.to)}: the people and gifts it brought in were taken back out.`
        : `Every import run between ${dd(p.from)} and ${dd(p.to)}, whether or not it was later undone.`,
      sql: (orgId, p) => {
        const col = p.undone ? "i.reversed_at" : "i.created_at";
        return {
          sql: `SELECT i.id, 'import' AS type, NULL::text AS donor_id, COALESCE(NULLIF(i.source_filename, ''), 'An import') AS name, ${orgDayOf(col, "i")} AS date,
                       ROUND(COALESCE(i.dollars_created, 0)::numeric, 2) AS amount,
                       COALESCE(i.donors_created, 0) || ' people, ' || COALESCE(i.gifts_created, 0) || ' gifts' || CASE WHEN i.reversed_at IS NOT NULL THEN ' · undone' ELSE '' END AS detail
                  FROM imports i
                 WHERE i.org_id = ? AND ${col} IS NOT NULL AND ${inOrgDays(col, "i", "?", "?")}`,
          args: [orgId, p.from, p.to],
        };
      },
    },
  };
};
