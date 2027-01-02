// server/core/newPerson.js · FIX-98. THE ONE PLACE THAT ADDS A PERSON.
//
// A door that adds somebody finds out first whether they are already here, in its own way and under its own lock. When it
// has to make them, it calls this. This writes the rows and does nothing else: no lookup, no lock, no transaction, no
// recount, no mark on an import, no after-change step. Those stay with the door, in the order it already had them.
//
//   await newPeople(run, { orgId, who: { id, name }, door: "quickbooks", people: [{ id, name, email }] })
//
// `run` is the CALLER'S OWN runner, (sql, params): db.js's run, or (s, p) => runTx(client, s, p) inside a transaction, so
// the person is saved, or undone, with everything else the door writes. One call is one statement.
//
// A PERSON IS A PLAIN OBJECT, { column: value }. A column left out gets the table's default; one given as null is saved as
// null. That difference is a door's to make, so nothing is filled in here. The organization and who added them are stamped
// here from orgId and who, letter for letter: the Trash and the audit trail find people by them (INV-4).
//
// A door that isn't on the list below, a column that isn't, a person nobody is named as adding, or more values than one
// statement can carry stops before the database hears of it. scripts/ci/arch-check.js (person-inserts) refuses a new
// `INSERT INTO donors` anywhere else; docs/decisions/people-and-records.md says the rule.
"use strict";
const { sql } = require("../db/sql");

// Every door that adds a person, in one place. The ones not moved yet are named too (FIX-98, PR 2 and 3).
const DOORS = {
  stripe: "an online gift, from Stripe",
  giving_source: "a gift from another giving source",
  till: "the till at an event",
  named_on_gift: "somebody named on a gift: an employer, a member of a couple",
  quickbooks: "QuickBooks, Create this person",
  public_api: "the public API",
  to_confirm: "a check under To confirm",
  deposit_slip: "a deposit slip",
  import_merge_undone: "an import's merge, undone",
  combined_import: "a file of people and gifts",
  people_import: "a file of people",
  import_linked_person: "somebody named on an imported row",
  spreadsheet_import: "a spreadsheet",
  history_import: "a file of notes and history",
  old_report: "an old report",
  volunteer_import: "a file of volunteers",
  volunteer_hours: "a file of volunteer hours",
  grant_import: "a file of grants",
};

// What a door may set. org_id, created_by and created_by_name are stamped here, never given.
const STAMPED = ["org_id", "created_by", "created_by_name"];
const COLUMNS = [
  "id", "name", "email", "email2", "phone", "mobile", "contact_name", "middle_name", "suffix", "salutation", "spouse_name",
  "address", "address2", "city", "state", "zip", "country",
  "kind", "person_types", "status", "stage", "suggested_stage", "donor_type", "board_member", "is_client", "funder_ein",
  "notes", "about_them", "tags", "custom_fields", "photo_source_url", "photo_fetch_status",
  "assigned_to", "assigned_to_name", "pending_assignee_invite_id", "pending_assignee_name",
  "total_giving", "gift_count", "first_gift_date", "last_gift_date", "last_gift_amount",
  "imported_sustainer", "imported_sustainer_amount", "imported_sustainer_last_gift",
  "external_donor_id", "external_donor_ids", "external_household_id", "created_import_id", "volunteer_import_id",
  "deceased", "deceased_date", "do_not_contact", "do_not_solicit", "do_not_mail", "do_not_email", "do_not_call",
  "auto_email_never", "auto_email_by", "auto_email_by_name", "auto_email_at",
  "email_unreachable", "email_unreachable_at", "email_unreachable_reason", "phone_unreachable", "phone_unreachable_reason",
  "address_unmailable", "address_unmailable_reason", "address_unmailable_at",
  "marks_kept", "marks_kept_at",
];
const KNOWN = new Set([...COLUMNS, ...STAMPED]);
const JSONB = new Set(["person_types", "external_donor_ids", "custom_fields"]);   // tags is text
const MAX_VALUES = 65535;                                        // the most one Postgres statement can carry

const stop = why => { throw new Error(`[newPerson] ${why} (server/core/newPerson.js)`); };
const isObject = v => v !== null && typeof v === "object" && !(v instanceof Date) && !Buffer.isBuffer(v);

async function newPeople(run, { orgId, who, door, people }) {
  if (!Object.prototype.hasOwnProperty.call(DOORS, door)) stop(`${JSON.stringify(door)} is not a door that adds people; name it in DOORS`);
  if (!orgId) stop("a person needs an organization");
  if (!who || !who.id) stop("a person needs somebody who added them");
  if (!people.length) return [];

  const columns = Object.keys(people[0]);
  for (const c of columns) {
    if (STAMPED.includes(c)) stop(`${c} comes from orgId and who, not from the person`);
    if (!KNOWN.has(c)) stop(`${JSON.stringify(c)} is not a column a door may set; add it to COLUMNS`);
  }

  // marks_kept_at is the database's own clock, never one of ours: the timeline line that says marks were kept is written
  // only for the statement whose NOW() it is (FIX-104).
  const cell = c => (c === "marks_kept_at" ? sql`NOW()` : JSONB.has(c) ? sql`?::jsonb` : sql`?`);
  const row = sql`(${sql.join([...columns.map(cell), sql`?`, sql`?`, sql`?`], sql`, `)})`;
  const params = [], rows = [];
  for (const p of people) {
    if (!p.id) stop("a person needs an id");
    if (Object.keys(p).length !== columns.length || !columns.every(c => Object.prototype.hasOwnProperty.call(p, c))) stop("everybody in one call needs the same columns");
    for (const c of columns) {
      const v = p[c];
      if (c === "marks_kept_at") { if (v !== "now") stop('marks_kept_at takes only "now", the database\'s own time'); continue; }
      if (JSONB.has(c)) { params.push(isObject(v) ? JSON.stringify(v) : v); continue; }
      if (isObject(v)) stop(`${c} holds text, not a list or an object`);
      params.push(v);
    }
    params.push(orgId, who.id, who.name);
    rows.push(row);
  }
  if (params.length > MAX_VALUES) stop(`${people.length} people is ${params.length} values, and one statement carries 65,535; send fewer at a time`);

  const names = sql.join([...columns, ...STAMPED].map(c => sql.id(c, KNOWN)), sql`, `);
  await run(sql`INSERT INTO donors (${names}) VALUES ${sql.join(rows, sql`, `)}`, params);
  return people.map(p => p.id);
}

module.exports = { newPeople, DOORS, COLUMNS, MAX_VALUES };
