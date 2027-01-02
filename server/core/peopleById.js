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

// FIX-192: inside a transaction, before a write about them: they stay as they are until it commits. In id order, and before
// their receipts, as an erasure, a merge and the Trash take them. Says whether one of them has gone: null, or { erased }.
async function holdPeople(query, orgId, ids) {
  const want = [...new Set(ids)];
  const held = await query("SELECT id, deleted_at, erased_at FROM donors WHERE org_id = ? AND id = ANY(?::text[]) ORDER BY id FOR KEY SHARE", [orgId, want]);
  return held.length === want.length && !held.some(d => d.deleted_at || d.erased_at) ? null : { erased: held.some(d => d.erased_at) };
}

module.exports = { peopleById, householdsById, holdPeople };
