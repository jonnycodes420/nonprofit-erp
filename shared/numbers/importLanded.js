// shared/numbers/importLanded.js · SIGNALS-1. WHAT ONE FILE BROUGHT EACH PERSON: how many gifts, and how much.
// Everyone the run made, and everyone it gave a gift to; a person with no gift in the file has 0 and $0.
"use strict";
const { MONEY } = require("./money");
async function landedByPerson(query, orgId, importId) {
  // One pass and no join: it runs in the import's own transaction, where the planner has no counts of the rows just
  // written, and a join it guesses at one row a side took minutes on a 25,000-person file.
  const rows = await query(
    `SELECT p.id, SUM(p.n)::int AS gifts, SUM(p.c)::bigint AS cents
       FROM (SELECT d.id, 0 AS n, 0 AS c FROM donors d WHERE d.org_id = ? AND d.created_import_id = ? AND d.deleted_at IS NULL
             UNION ALL SELECT y.donor_id, CASE WHEN ${MONEY("y")} THEN 1 ELSE 0 END, CASE WHEN ${MONEY("y")} THEN ROUND(y.amount::numeric * 100) ELSE 0 END
               FROM gifts y WHERE y.org_id = ? AND y.import_id = ?) p
      WHERE p.id IS NOT NULL GROUP BY p.id`, [orgId, importId, orgId, importId]);
  return rows.map(r => ({ personId: r.id, gifts: r.gifts, cents: Number(r.cents) }));
}
module.exports = { landedByPerson };
