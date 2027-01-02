// server/figures/majorGifts.js · HOUSE-1 item 4. THE MAJORGIFTS FIGURE SOURCES.
//
// figureSources.js (FIX-2 A, "every number opens") split by domain, moved
// VERBATIM: each piece below is marked "// SPLIT-2 figureSources.js piece N"
// and readSource("figureSources.js") (scripts/lib/readSource.js) lays the
// pieces back in N order, which is figureSources.js as it was. The lines
// outside the pieces only wire the files together.
"use strict";
// Each piece is [its place in the original order, its sources].
module.exports = [
[33, {
// SPLIT-2 figureSources.js piece 33
  "pipeline-stage": {
    label: "Prospects in this stage",
    majorGifts: true,   // FIX-253: the board's own people (./majorGiftsRule.js)
    measure: () => "count",
    params: { stage: "word:required" },
    // LEDGER-1 item 2: shared/numbers/pipeline.js's rule, the one Home's card and the board count by.
    sentence: p => (p && p.stage === "lapsed"
      ? "Everyone on a fundraiser's board marked Lapsed. Lapsed is not a stage: they are counted beside the pipeline, not in it."
      : "Everyone a fundraiser is assigned to who is in this stage today (the stage a person placed, else the one their giving suggests)."),
    sql: (orgId, p) => {
      const PL = require("../../shared/numbers/pipeline");
      return {
        sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, d.last_gift_date AS date, NULL::numeric AS amount, ${PL.STAGE_OF("d")} AS detail
                FROM donors d WHERE d.org_id = ? AND ${p.stage === "none" ? "d.deleted_at IS NULL AND d.assigned_to IS NOT NULL AND d.stage IS NULL" : `${PL.ON_A_BOARD("d")} AND ${PL.STAGE_OF("d")} = ?`}`,
        args: p.stage === "none" ? [orgId] : [orgId, p.stage],
        order: "name, id",
      };
    },
  },
// SPLIT-2 end
}],
];
