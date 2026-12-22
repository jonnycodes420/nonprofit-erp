// shared/numbers/contacted.js · AGENT-6. WHAT COUNTS AS CONTACT.
//
// A call, a meeting, an email or a stewardship touch logged with the person. A note on the record, a receipt and a bulk
// mailing are not contact. The Donors list's "Last contact" column and filter, and Atlas, read the types here.
"use strict";
const CONTACT_TYPES = Object.freeze(["call", "meeting", "email", "stewardship"]);
const CONTACT_IN = CONTACT_TYPES.map(t => `'${t}'`).join(",");
// SQL: interaction row `i` is a contact.
const IS_CONTACT = (i = "i") => `${i}.type IN (${CONTACT_IN})`;
// THREAD-4 · the calls one person logged between two civil days (inclusive): how many, and the live people they were
// with. Sample rows and people since deleted or erased are left out. The morning email's notice and quiet line read it.
async function callsBy(query, orgId, userId, { from, to }) {
  const rows = await query(
    `SELECT i.donor_id FROM interactions i JOIN donors d ON d.id = i.donor_id AND d.org_id = i.org_id
      WHERE i.org_id = ? AND i.type = 'call' AND i.created_by = ? AND i.is_sample IS NOT TRUE
        AND LEFT(i.date, 10) >= ? AND LEFT(i.date, 10) <= ? AND d.deleted_at IS NULL AND d.erased_at IS NULL`,
    [orgId, userId, from, to]);
  return { calls: rows.length, people: [...new Set(rows.map(r => r.donor_id))] };
}
// THREAD-4 · what a call list needs from each named record: its name, kind and employer. Map id -> { name, kind, employer }.
async function callFacts(query, orgId, ids) {
  if (!ids || !ids.length) return new Map();
  const rows = await query(`SELECT id, name, kind, NULLIF(trim(COALESCE(employer, '')), '') AS employer FROM donors WHERE org_id = ? AND id = ANY(?)`, [orgId, ids]);
  return new Map(rows.map(r => [r.id, { name: r.name, kind: r.kind, employer: r.employer }]));
}
module.exports = { CONTACT_TYPES, IS_CONTACT, callsBy, callFacts };
