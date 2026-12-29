// server/core/peopleById.js · People and households by id, for a product that holds a paper naming them (FIX-202: a
// year-end statement beside what is on file). The caller says which columns of `donors d` it needs. It reads.
"use strict";

// The people with these ids, and everybody in `houseIds`. In the Trash and erased included: the caller says what to do.
async function peopleById(query, orgId, cols, ids, houseIds = []) {
  if (!ids.length && !houseIds.length) return [];
  return query(`SELECT ${cols} FROM donors d WHERE d.org_id = ? AND (d.id = ANY(?::text[])${houseIds.length ? " OR d.household_id = ANY(?::text[])" : ""})`, [orgId, ids, ...(houseIds.length ? [houseIds] : [])]);
}
async function householdsById(query, orgId, ids) {
  return ids.length ? query("SELECT id, name, primary_donor_id FROM households WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]) : [];
}

module.exports = { peopleById, householdsById };
