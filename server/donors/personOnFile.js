// server/donors/personOnFile.js · HONEST-16 item 2. A PERSON IS NEVER FILED TWICE SILENTLY.
//
// Fleet, 16 Dec: three records named Ledger Recheck One and four named Ledger Recheck Two, each added with no question.
// The + Add form asked only when the EMAIL was on file; To confirm and Add a volunteer asked nothing about a name.
//
// One match, one question, for every form a person types somebody new into: the exact name (case and spacing aside) or
// the exact email of a live person or organization in this org.
//   Donors, + Add             POST /donors { askFirst }                    "Open them" / "Add anyway"
//   Record a gift, + New      POST /gifts/new-person (quickAdd.js)         "Use Maria Lopez" / "No, add a new person"
//   To confirm, a new person  POST /capture/:id/confirm { newPerson }      "Open them" / "Add anyway"
//   Add a volunteer           POST /volunteer-hub/people { askFirst }      "Open them" / "Add anyway"
//   Tell Steward, a new name  POST /voice/memos/:id/people { add }         the question, and she picks or adds anyway
// The answer "add anyway" is confirmNew: true. A caller that sends no askFirst (the API) is not asked, as before; every
// save still answers with the shared-email warning (dataHealth/integrity.js).
"use strict";
const { EVERYONE } = require("../../shared/numbers/everyone");

const tidy = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim();

// Everybody live with this name or this email, the email's own people first, then the one on file longest.
async function onFile(query, orgId, { name, email, exceptId = null } = {}) {
  const n = tidy(name).toLowerCase(), e = require("../dataHealth/realValues").realEmail(email) || "";
  if (!n && !e) return [];
  const rows = await query(
    `SELECT d.id, d.name, d.email, d.kind, (? <> '' AND LOWER(TRIM(d.email)) = ?) AS by_email,
            (? <> '' AND LOWER(REGEXP_REPLACE(TRIM(d.name), '\\s+', ' ', 'g')) = ?) AS by_name
       FROM donors d
      WHERE d.org_id = ? AND ${EVERYONE("d")} AND d.id IS DISTINCT FROM ?
        AND ((? <> '' AND LOWER(REGEXP_REPLACE(TRIM(d.name), '\\s+', ' ', 'g')) = ?) OR (? <> '' AND LOWER(TRIM(d.email)) = ?))
      ORDER BY 5 DESC, d.created_at ASC NULLS LAST, d.id LIMIT 20`, [e, e, n, n, orgId, exceptId, n, n, e, e]);
  return rows.map(r => ({ id: r.id, name: r.name, email: r.email || null, byEmail: r.by_email === true, byName: r.by_name === true }));
}

// The question, or null. Says which of the two matched, and how many records there are.
function question(matches, { name, email } = {}) {
  if (!matches.length) return null;
  const on = matches.filter(m => m.byEmail), m = matches[0], more = matches.length - 1;
  const many = more > 0 ? ` and ${more} more` : "";
  const sentence = on.length
    ? `${tidy(email).toLowerCase()} is already on ${m.name || "a person with no name"}${many}. Open them, or add a new person anyway?`
    : more > 0 ? `${matches.length} records are already named ${tidy(name)}. Open them, or add a new person anyway?`
      : `${m.name} is already on file${m.email ? ` (${m.email})` : ""}. Open them, or add a new person anyway?`;
  return { error: on.length ? "email_on_file" : "name_on_file", code: "person_on_file", sentence,
    ...(on.length ? { email: tidy(email).toLowerCase() } : {}), others: matches.map(x => ({ id: x.id, name: x.name, email: x.email })) };
}

// What a form asks before it adds somebody: the 409's body, or null to go on.
async function askBeforePerson(query, orgId, b) {
  if (b && b.confirmNew === true) return null;
  return question(await onFile(query, orgId, b || {}), b || {});
}

module.exports = { onFile, question, askBeforePerson };
