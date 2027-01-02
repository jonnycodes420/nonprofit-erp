// server/donors/trashWhose.js · FIX-232. WHOSE A DELETED ROW IS, FOR STAFF WHO SEE ONLY THEIR OWN PEOPLE.
//
// Undo is open to them for what they deleted themselves, while its person is theirs (POST /deleted-records/:id/restore, one
// at a time). The row is gone, so its copy says who it is about, and who is theirs is asked now, not as it was when it went:
//   a task        as Tasks asks: its person theirs, its household theirs; about neither, one given to them or made by them
//   a link        both people
//   a household   everybody who was in it, and the person it is named for
//   anything else its person (a note, a pledge, a next step)
// A person, a campaign, a meeting on the calendar and anything that names nobody stay with an admin. So does everything in
// the Trash itself: the list, and putting people back.
"use strict";
const { query } = require("../../db");
const PF = require("../auth/portfolio");
const SENTENCE = "It could not be put back. An admin can do it.";

async function theirs(user, orgId, ids) {
  const list = [...new Set(ids.filter(Boolean).map(String))];
  if (!list.length || ids.some(i => !i)) return false;
  const v = PF.visibleSql({ user: { ...user, orgId } }, "d");
  return (await query(`SELECT d.id FROM donors d WHERE d.org_id = ? AND d.id = ANY(?::text[])${v.sql}`, [orgId, list, ...v.args])).length === list.length;
}

async function hidden(user, orgId, id) {
  const [t] = await query("SELECT table_name, row_data, created_by FROM deleted_records WHERE id = ? AND org_id = ?", [String(id), orgId]);
  if (!t) return false;   // the route answers its own not found
  if (String(t.created_by) !== String(user.userId)) return true;
  const row = (typeof t.row_data === "string" ? JSON.parse(t.row_data) : t.row_data) || {};
  if (t.table_name === "donors") return true;
  if (t.table_name === "tasks") {
    if (!row.donor_id && !row.household_id) return ![row.assigned_to, row.created_by].map(String).includes(String(user.userId));
    return !(!row.donor_id || await theirs(user, orgId, [row.donor_id])) || !(!row.household_id || await PF.ownHousehold(user, orgId, row.household_id));
  }
  if (t.table_name === "donor_relationships") return !(await theirs(user, orgId, [row.donor_id_a, row.donor_id_b]));
  if (t.table_name === "households") return !(await theirs(user, orgId, [...(((row.__with || {}).member_ids) || []), ...(row.primary_donor_id ? [row.primary_donor_id] : [])]));
  return !(await theirs(user, orgId, [row.donor_id]));
}
PF.registerRule("deletedrecord", hidden);

module.exports = { SENTENCE };
