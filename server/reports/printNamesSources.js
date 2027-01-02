// server/reports/printNamesSources.js · FIX-200. WHAT OPENS BEHIND A PRINTED NAME, AND WHO ISN'T ON THE LIST.
//   print-names-gifts  the gifts a home gave by name in the year, and what was refunded from them since
//   print-names-left   the people under "Not on the list": gave only anonymously, had everything refunded, or below the lowest level
// Both read the same list the page does (printNames.js), so a number and its rows can't disagree.
"use strict";
const { LABEL, SENTENCE } = require("../../shared/numbers/givenByName");
const LEFT = {
  anonymous: { label: "Gave only anonymously", sentence: "People whose gifts in these dates were all marked anonymous. They are never named in the annual report." },
  refunded: { label: "Had everything refunded", sentence: "People whose gifts in these dates were all refunded since, whenever the refund was made." },
  below: { label: "Gave less than your lowest level", sentence: "Homes and people who gave by name in these dates, but less than the lowest giving level." },
};

module.exports = function printNamesSources({ FigureParamError, query }) {
  const list = (orgId, p) => require("./printNames").printNames(query, orgId, p);
  return {
    "print-names-gifts": {
      label: LABEL,
      measure: () => "sum",
      params: { person: "id:required", from: "date:required", to: "date:required" },
      sentence: () => SENTENCE,
      js: async (orgId, p) => {
        const { given } = await list(orgId, p), home = given.homes.people(given.homes.of(p.person));
        const rows = home.flatMap(id => (given.gave.get(id) || { rows: [] }).rows);
        return rows.sort((a, b) => String(b.date).localeCompare(String(a.date)) || (a.id < b.id ? 1 : -1))
          .map(r => ({ id: r.id, type: "gift", donor_id: r.donor_id, name: r.name, date: r.date, amount: r.amount, detail: r.refund ? (r.lost ? require("../../shared/numbers/disputeRows").TAKEN : "Refunded") : r.credited ? "Sent by a giving fund, credited to them" : null }));
      },
    },
    "print-names-left": {
      label: "Not on the list",
      measure: () => "count",
      params: { kind: "word:required", from: "date:required", to: "date:required" },
      sentence: p => (LEFT[p.kind] || LEFT.below).sentence,
      js: async (orgId, p) => {
        if (!LEFT[p.kind]) throw new FigureParamError("kind must be anonymous, refunded or below.");
        const { placed } = await import("../../shared/printNames.js"), l = await list(orgId, p);
        const row = (id, name, amount) => ({ id, type: "donor", donor_id: id, name, date: null, amount, detail: LEFT[p.kind].label });
        if (p.kind === "below") return placed(l.rows, l.levels).below.map(r => row(r.id, r.name, r.cents / 100));
        const ids = p.kind === "anonymous" ? l.anonymousOnly : l.refunded;
        const people = await query("SELECT id, name FROM donors WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY name, id", [orgId, ids]);
        return people.map(d => row(d.id, d.name, null));
      },
    },
  };
};
