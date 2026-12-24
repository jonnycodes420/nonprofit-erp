// shared/numbers/everyone.js · INTEGRITY-1 (W-1107-Prod-04). WHO "EVERYONE" IS.
//
// Everyone = the active people records in the org: donors and contacts. A
// row in `donors` (organisations and non-donor people are rows there too,
// CLAUDE.md "One person record") that is not in the trash, not an erased
// shell (TRUTH-2) and not archived (THREAD-3). Users are never in it: a user
// is a row in `users`, and a staff or board person is in it only as a person
// record of their own. Donors + Contacts = Everyone, by construction
// (groups.directoryRoles counts contacts as everyone who is not a donor).
//
// The Directory's tabs, its list and the people total on /donors/summaries
// read this one fragment. Money surfaces keep archived people (THREAD-3) and
// read shared/numbers/households.js PERSON, which is a different question.
"use strict";

// SQL: `d` (an alias or the bare table name) is one of Everyone.
const EVERYONE = (d = "donors") => `(${d}.deleted_at IS NULL AND ${d}.erased_at IS NULL AND ${d}.archived_at IS NULL)`;

const SENTENCE = "Everyone: every active person record here, donors and contacts, not counting anyone in the trash, archived, or erased, and never a user's login.";

// JS, over donors rows already read: the same rule. TRUTH-4: Communications'
// "people in it" counts read this, so "with email" can never exceed Everyone.
const isEveryone = d => !!d && !d.deleted_at && !d.erased_at && !d.archived_at;
const hasEmail = d => !!(d && d.email && String(d.email).trim());

// ACCESS-2: `visible` (server/auth/portfolio.js visibleSql) narrows Everyone to
// a portfolio user's people; omitted, it is the whole org.
async function everyoneCount(query, orgId, visible) {
  const v = visible && visible.sql ? visible : { sql: "", args: [] };
  const [r] = await query(`SELECT COUNT(*)::int AS n FROM donors WHERE donors.org_id = ? AND ${EVERYONE("donors")}${v.sql}`, [orgId, ...v.args]);
  return r ? Number(r.n) : 0;
}

// FIX-89: the same people by id, and who some of them are, so another product reads a person here and never the table.
const everyoneIds = async (query, orgId) => (await query(`SELECT d.id FROM donors d WHERE d.org_id = ? AND ${EVERYONE("d")}`, [orgId])).map(r => r.id);
const whoAre = (query, orgId, ids) => query(`SELECT id, name, deceased, do_not_contact, gift_count FROM donors WHERE org_id = ? AND id = ANY(?) ORDER BY name, id`, [orgId, ids]);
// Who may be contacted at all, with the phone and what is known of it: never the deceased or a do-not-contact.
const mayCall = (query, orgId, ids) => query(`SELECT id, name, phone, mobile, do_not_call, phone_unreachable FROM donors
  WHERE org_id = ? AND id = ANY(?) AND deleted_at IS NULL AND erased_at IS NULL AND deceased IS NOT TRUE AND do_not_contact IS NOT TRUE`, [orgId, ids]);

module.exports = { EVERYONE, SENTENCE, everyoneCount, everyoneIds, whoAre, mayCall, isEveryone, hasEmail };
