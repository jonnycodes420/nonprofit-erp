// shared/numbers/statementPeople.js · HONEST-16 item 4. WHO A YEAR'S STATEMENTS ARE FOR, AND THE DONORS EXPORT'S ROWS.
// Core's answers for server/receipts/statementLedger.js, which names no Core table itself.
"use strict";
const { ON_DONORS_TAB } = require("./recordsGap");
const { IN_TRASH } = require("./trash");

// Map id -> { id, erased, trashed, deceased } for the people on some statements.
async function standingOf(query, orgId, ids) {
  if (!ids.length) return new Map();
  return new Map((await query(`SELECT d.id, d.erased_at IS NOT NULL AS erased, ${IN_TRASH("d")} AS trashed, d.deceased IS TRUE AS deceased FROM donors d WHERE d.org_id = ? AND d.id = ANY(?::text[])`, [orgId, ids])).map(d => [d.id, d]));
}

// The Donors export with households together: everyone on the Donors tab, and the others in their households.
async function exportRows(query, orgId) {
  const [x] = await query(
    `WITH tab AS (SELECT d.id, d.household_id FROM donors d WHERE d.org_id = ? AND ${ON_DONORS_TAB("d")})
     SELECT (SELECT COUNT(*) FROM tab)::int AS tab,
            (SELECT COUNT(*) FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.household_id IN (SELECT household_id FROM tab WHERE household_id IS NOT NULL)
               AND NOT EXISTS (SELECT 1 FROM tab WHERE tab.id = d.id))::int AS others`, [orgId, orgId]);
  return { tab: x.tab, others: x.others, rows: x.tab + x.others };
}

module.exports = { standingOf, exportRows };
