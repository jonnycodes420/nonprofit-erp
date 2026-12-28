// server/core/atAddress.js · FIX-132. THE PEOPLE AT ONE EMAIL ADDRESS, READ FOR THE EMAILS THAT GO THERE.
//
// An address is compared by its key (emailKey, shared/numbers/onePerson.js): capitals and outside spaces aside. Core's,
// so a campaign or a journey asks here instead of reading people itself.
"use strict";
const { query } = require("../../db");
const { emailKey, EMAIL_KEY_SQL } = require("../../shared/numbers/onePerson");

const ON_FILE = "deleted_at IS NULL AND erased_at IS NULL";

// Everybody on file at the address.
async function peopleAt(orgId, email) {
  const key = emailKey(email);
  return key ? query(`SELECT * FROM donors WHERE org_id = ? AND ${EMAIL_KEY_SQL("email")} = ? AND ${ON_FILE}`, [orgId, key]) : [];
}

// The others in this person's household or at their address: { id, name, deceased, total_giving }.
async function closeTo(orgId, person) {
  const near = (where, value) => query(`SELECT id, name, deceased, total_giving FROM donors WHERE org_id = ? AND ${where} AND id <> ? AND ${ON_FILE}`, [orgId, value, person.id]);
  return [...(person.household_id ? await near("household_id = ?", person.household_id) : []), ...(emailKey(person.email) ? await near("LOWER(email) = ?", emailKey(person.email)) : [])];
}

// Of these people, whoever has the address, in the Trash or not: an email that went there went there.
async function whoHas(orgId, email, ids) {
  const key = emailKey(email);
  return key && ids.length ? (await query(`SELECT id FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND ${EMAIL_KEY_SQL("email")} = ?`, [orgId, ids, key])).map(r => r.id) : [];
}

// One person, for an email that named them. Nothing once they are erased.
async function namedOn(orgId, id) {
  const [p] = await query("SELECT id, name, kind, deceased, email, household_id, spouse_name FROM donors WHERE id = ? AND org_id = ? AND erased_at IS NULL", [id, orgId]);
  return p || null;
}

// FIX-160: what the marks say now for people at these addresses: { id, email (small letters), deceased, saysNo, noAsk }. `ids` are the
// people already known to be there, so an address saved with a stray space is found without reading everybody.
async function marksAt(orgId, emails, ids) {
  return (await query(`SELECT id, email, deceased, do_not_contact, do_not_email, email_unreachable, do_not_solicit FROM donors
      WHERE org_id = ? AND ${ON_FILE} AND (id = ANY(?::text[]) OR LOWER(email) = ANY(?::text[]))`, [orgId, ids, emails]))
    .map(r => ({ id: r.id, email: emailKey(r.email), deceased: r.deceased === true, saysNo: [r.do_not_contact, r.do_not_email, r.email_unreachable].includes(true), noAsk: r.do_not_solicit === true }));
}

// FIX-159: the people in the Trash because they were merged into somebody. What they were marked is the kept record's to say now.
const mergedAway = async orgId => new Set((await query("SELECT merged_id FROM donor_merges WHERE org_id = ? AND undone_at IS NULL", [orgId])).map(r => r.merged_id));

module.exports = { mergedAway, marksAt, peopleAt, closeTo, whoHas, namedOn };
