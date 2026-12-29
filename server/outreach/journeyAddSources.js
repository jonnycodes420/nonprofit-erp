// server/outreach/journeyAddSources.js · FIX-206. THE TWO NUMBERS OF AN ADD THAT STOPPED OPEN THEIR PEOPLE.
// Registered in server/reports/sourceModules.js. Whose they are is worked out in journeyAddPeople.js, for the number and its rows alike.
//   journey-add-started      the people this add to a journey started
//   journey-add-not-reached  the people it had still to reach when it stopped
"use strict";
const { withPeople } = require("../figures/withPeople");
const WHO = require("./journeyAddPeople");

const rows = (orgId, q, detail) => withPeople(orgId, { onFile: false, order: "name ASC, id", args: q.args,
  sql: `SELECT s.id, 'donor' AS type, s.donor_id, NULL::text AS date, NULL::numeric AS amount, '${detail}' AS detail FROM (${q.sql}) s` });

module.exports = function journeyAddSources() {
  return {
    "journey-add-started": {
      label: "Started this journey",
      measure: () => "count",
      params: { batch: "id:required" },
      sentence: () => "Each person this add started on the journey before it stopped, one row per person.",
      sql: (orgId, p) => rows(orgId, WHO.startedSql(orgId, p.batch), "Started"),
    },
    "journey-add-not-reached": {
      label: "Not reached",
      measure: () => "count",
      params: { batch: "id:required" },
      sentence: () => "Each person checked for this add that it had not come to when it stopped. Adding the same people again reaches them, and nobody starts twice.",
      sql: (orgId, p) => rows(orgId, WHO.notReachedSql(orgId, p.batch), "Not reached"),
    },
  };
};
