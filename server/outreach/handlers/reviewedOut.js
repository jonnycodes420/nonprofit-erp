// server/outreach/handlers/reviewedOut.js · FIX-61. WHAT REVIEW TOOK OUT OF AN IMPORT'S GIFTS.
// Home's Review can mark an imported row "Not a gift" or "Partly a gift": its dollars leave giving and stay in Finance. The
// import's check page then held less than its file and said "Something is off". insight_reviews keeps the row as it was and
// the part taken out, so the page names them; Undo deletes the review, and the line goes with it.
"use strict";
const { centsOf, sumCents } = require("../../../shared/numbers/money");
require("../../money/takenOut").on("review", async (query, orgId, importId) => {
  const rows = (await query(`SELECT CASE WHEN decision = 'partly' THEN received ELSE (row_data->>'amount')::numeric END AS amount, (row_data->>'import_row')::int AS line
      FROM insight_reviews WHERE org_id = ? AND decision IN ('not_gift', 'partly') AND row_data->>'import_id' = ? ORDER BY 2`, [orgId, importId]))
    .map(r => ({ cents: centsOf({ amount: r.amount }), line: r.line }));
  return { rows: rows.length, cents: sumCents(rows), lines: rows.map(r => r.line).filter(x => x != null).slice(0, 50),
    words: "marked not a gift, in whole or in part, so that money is in Finance and not in giving" };
});
