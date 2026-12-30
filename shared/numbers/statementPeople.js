// shared/numbers/statementPeople.js · HONEST-16 item 4. WHO A YEAR'S STATEMENTS ARE FOR, AND THE DONORS EXPORT'S ROWS.
// Core's answers for server/receipts/statementLedger.js, which names no Core table itself.
"use strict";
const { ON_DONORS_TAB } = require("./recordsGap");
const { IN_TRASH } = require("./trash");

// Map id -> { id, erased, trashed, deceased } for the people on some statements.
async function standingOf(query, orgId, ids) {
  if (!ids.length) return new Map();
  return new Map((await query(`SELECT d.id, d.erased_at, d.deleted_at, d.erased_at IS NOT NULL AS erased, ${IN_TRASH("d")} AS trashed, d.deceased IS TRUE AS deceased FROM donors d WHERE d.org_id = ? AND d.id = ANY(?::text[])`, [orgId, ids])).map(d => [d.id, d]));
}

// The Donors export with households together: everyone on the Donors tab, and the others in their households.
async function exportRows(query, orgId) {
  const [x] = await query(
    // FIX-70: one pass over the people, each household's "has someone on the tab" beside them. Joined to itself, the list
    // was read once per person whenever the database's counts were behind (just after an import or a big run).
    `SELECT COUNT(*) FILTER (WHERE p.tab)::int AS tab, COUNT(*) FILTER (WHERE p.live AND NOT p.tab AND p.household_id IS NOT NULL AND p.home)::int AS others
       FROM (SELECT x.*, BOOL_OR(x.tab) OVER (PARTITION BY x.household_id) AS home
               FROM (SELECT d.household_id, COALESCE((${ON_DONORS_TAB("d")}), false) AS tab, (d.deleted_at IS NULL AND d.erased_at IS NULL) AS live FROM donors d WHERE d.org_id = ?) x) p`, [orgId]);
  return { tab: x.tab, others: x.others, rows: x.tab + x.others };
}

module.exports = { standingOf, exportRows };
