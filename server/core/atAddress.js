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

// The records, in the household or at the address, of the spouse typed on this person: "Cal Webb", "Dr. Cal Webb".
async function typedSpouse(orgId, person) {
  const first = String(person.spouse_name || "").trim().split(/\s+/)[0].toLowerCase();
  return first ? (await closeTo(orgId, person)).filter(p => String(p.name || "").toLowerCase().split(/\s+/).slice(0, 2).includes(first)) : [];
}

// FIX-316 · ON PAPER: the spouse a printed letter or a note greets beside each of these people, Map id -> name. A word that is
// no name ("None") and somebody whose own record says they have died are left off, so nobody's envelope holds them.
async function spousesOnPaper(orgId, ids) {
  const { partnerIn } = await import("../../shared/partnerName.js"), out = new Map();
  const people = ids.length ? await query(`SELECT id, name, email, household_id, spouse_name FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND COALESCE(spouse_name, '') <> '' AND ${ON_FILE}`, [orgId, ids]) : [];
  for (const p of people) {
    const said = partnerIn(p.spouse_name, p.name), them = said && said.name ? await typedSpouse(orgId, p) : [];
    if (said && said.name && !(them.length && them.every(t => t.deceased === true))) out.set(p.id, said.name);
  }
  return out;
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

// FIX-160: what the marks say now for people at these addresses: { id, email (small letters), deceased, saysNo }. `ids` are the
// people already known to be there, so an address saved with a stray space is found without reading everybody.
async function marksAt(orgId, emails, ids) {
  return (await query(`SELECT id, email, deceased, do_not_contact, do_not_email, email_unreachable FROM donors
      WHERE org_id = ? AND ${ON_FILE} AND (id = ANY(?::text[]) OR LOWER(email) = ANY(?::text[]))`, [orgId, ids, emails]))
    .map(r => ({ id: r.id, email: emailKey(r.email), deceased: r.deceased === true, saysNo: [r.do_not_contact, r.do_not_email, r.email_unreachable].includes(true) }));
}

// FIX-159: who each of these addresses is about, for a mark that has to follow the person: Map address -> { main, people }.
// `main`: somebody on file has it as their main one, and then only they and anybody in the Trash with it count. Otherwise it is
// whoever whoseAddress.js says: a second address, one from before, a merged record's, the Trash's. `known`: Map address -> ids
// already known to have it, so one saved with a stray space is found.
async function aboutPeople(orgId, emails, known) {
  const W = require("./whoseAddress"), said = await W.whose(query, orgId, emails), idsOf = e => [...new Set([...(known.get(e) || []), ...(said.get(e) || [])])];
  const all = [...new Set(emails.flatMap(idsOf))];
  const rows = all.length ? await query(`SELECT d.id, d.email, d.deleted_at, d.deceased, d.do_not_contact, d.do_not_email, d.do_not_solicit FROM donors d
      WHERE d.org_id = ? AND d.id = ANY(?::text[]) AND d.erased_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id = d.org_id AND m.merged_id = d.id AND m.undone_at IS NULL)`, [orgId, all]) : [];
  const byId = new Map(rows.map(r => [r.id, { id: r.id, email: emailKey(r.email), inTrash: !!r.deleted_at, noAsk: r.do_not_solicit === true, saysNo: [r.deceased, r.do_not_contact, r.do_not_email].includes(true) }]));
  return new Map(emails.map(e => {
    const there = idsOf(e).map(id => byId.get(id)).filter(Boolean), main = there.some(p => !p.inTrash && p.email === e);
    return [e, { main, people: main ? there.filter(p => p.email === e) : there }];
  }));
}
// Every address somebody marked do not ask for money has or had, but for the people in `except` (samples).
async function addressesOfMarked(orgId, except) {
  const ids = (await query("SELECT id FROM donors WHERE org_id = ? AND do_not_solicit AND erased_at IS NULL", [orgId])).map(r => r.id).filter(id => !except.has(id));
  return ids.length ? require("./whoseAddress").everyAddress(query, orgId, ids) : [];
}

module.exports = { typedSpouse, spousesOnPaper, aboutPeople, addressesOfMarked, marksAt, peopleAt, closeTo, whoHas, namedOn };
