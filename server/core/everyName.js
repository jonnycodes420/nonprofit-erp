// server/core/everyName.js · IMPORT-15. EVERY NAME A PERSON HAS HAD HERE, for asking whose an ID in a file is (shared/sheetRead/whoseId.js).
//
// A file goes on saying what it said. She marries, a company takes a new name, somebody transitions, and staff change the
// record; next month's export still has the old name and the old email beside the ID. So these are all theirs:
//   · the name now, as their file wrote it (asWritten.js nameOf), and the name the file gave before staff changed it (filed)
//   · the names merged into them (atOneEmail.js)
//   · every name and email the record had before a change, whichever door changed it (person_changes). An erasure deletes those.
// Only for an ID. Who a row is by its email or its name alone is still asked of the names they have now.
"use strict";
const AW = require("./asWritten"), { foldedNames } = require("./atOneEmail");

// rows: [{ id, name, ...what nameOf reads }] -> Map id -> { names: [own first, ...], pastEmails: [] }
async function everyName(query, orgId, rows) {
  const ids = [...new Set(rows.map(r => r.id))], out = new Map();
  if (!ids.length) return out;
  const folded = await foldedNames(query, orgId, ids), was = new Map();
  for (const r of await query(`SELECT DISTINCT donor_id, before->>'name' AS name, LOWER(TRIM(before->>'email')) AS email FROM person_changes
      WHERE org_id=? AND donor_id = ANY(?::text[]) AND (COALESCE(before->>'name','') <> '' OR COALESCE(before->>'email','') <> '')`, [orgId, ids])) was.has(r.donor_id) ? was.get(r.donor_id).push(r) : was.set(r.donor_id, [r]);
  for (const r of rows) {
    const f = AW.filed(r), past = was.get(r.id) || [];
    out.set(r.id, { names: [AW.nameOf(r), ...(f && f.saved !== r.name ? [{ name: f.name, title: f.salutation, middle: f.middleName, suffix: f.suffix }] : []), ...(folded.get(r.id) || []), ...new Set(past.map(p => p.name).filter(Boolean))],
      pastEmails: [...new Set(past.map(p => p.email).filter(Boolean))] });
  }
  return out;
}
module.exports = { everyName };
