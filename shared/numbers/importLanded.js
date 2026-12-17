// shared/numbers/importLanded.js · SIGNALS-1. WHAT ONE FILE BROUGHT EACH PERSON: how many gifts, and how much.
// Everyone the run made, and everyone it gave a gift to; a person with no gift in the file has 0 and $0.
"use strict";
const { MONEY } = require("./money");
async function landedByPerson(query, orgId, importId) {
  const rows = await query(
    `SELECT p.id, COALESCE(g.n, 0)::int AS gifts, COALESCE(g.c, 0)::bigint AS cents
       FROM (SELECT d.id FROM donors d WHERE d.org_id = ? AND d.created_import_id = ? AND d.deleted_at IS NULL
             UNION SELECT x.donor_id FROM gifts x WHERE x.org_id = ? AND x.import_id = ?) p
       LEFT JOIN (SELECT y.donor_id, COUNT(*) AS n, SUM(ROUND(y.amount::numeric * 100)) AS c FROM gifts y WHERE y.org_id = ? AND y.import_id = ? AND ${MONEY("y")} GROUP BY 1) g ON g.donor_id = p.id
      WHERE p.id IS NOT NULL`, [orgId, importId, orgId, importId, orgId, importId]);
  return rows.map(r => ({ personId: r.id, gifts: r.gifts, cents: Number(r.cents) }));
}
module.exports = { landedByPerson };
