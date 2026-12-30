// server/majorGifts/plannedSources.js · HOME-7 item 3. "N HAVE TOLD YOU YOU'RE IN THEIR WILL".
// Home's Planned giving card leads with the people whose record holds a bequest (planned_gifts,
// the profile's Giving tab, Planned giving), and the figure opens exactly those people.
"use strict";

// FIX-253 (server/figures/majorGiftsRule.js): why these two don't need the Major gifts tick.
const OPEN = "Planned gifts are on each person's profile, and the Donors list shows and filters \"Planned gift on file\", for everybody on staff.";

module.exports = function plannedSources() {
  const PO = require("./plannedOnFile");
  return {
    // MONEY-5 item 3: Home's "N on file", the people plannedOnFile.js says hold a planned gift.
    "planned-on-file": {
      majorGifts: OPEN,
      label: "Planned gifts on file",
      measure: () => "count",
      params: {},
      sentence: () => PO.ON_FILE_SENTENCE,
      sql: orgId => PO.onFileRowsSql(orgId),
    },
    "planned-bequests": {
      majorGifts: OPEN,
      label: "Told you you're in their will",
      measure: () => "count",
      params: {},
      sentence: () => "Everyone whose record holds a bequest under Planned giving (the profile's Giving tab). One row per person.",
      sql: orgId => ({
        sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, MAX(pg.date_indicated)::text AS date, NULL::numeric AS amount, 'Bequest' AS detail
                FROM planned_gifts pg JOIN donors d ON d.id = pg.donor_id AND d.org_id = pg.org_id
               WHERE pg.org_id = ? AND pg.type = 'bequest' AND d.deleted_at IS NULL GROUP BY d.id, d.name`,
        args: [orgId], order: "name, id",
      }),
    },
  };
};
