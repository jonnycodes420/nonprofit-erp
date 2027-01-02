// server/core/keptAddresses.js · FIX-189. WHAT A LIST SAID ABOUT AN ADDRESS NOBODY HAS YET (kept_address_marks).
//
// The one reader and writer of that table outside the database itself, which puts the marks on whoever is added with the address
// later, whatever door they come by (server/db/changes/2027-01-02-fix189.js). Who an address belongs to, as a file is read, is
// server/imports/addressMarks.js.
//
//   · keepAddresses: the import's write. Undo forgets them; "Preview first" holds them back until acceptKept.
//   · peopleAt: the records an address may belong to, as the import's preview needs them.
//   · keptFlags: what donorMailDecision asks for an address nobody on file has. A read that fails is thrown, and nothing is sent.
//   · askedAgain: they asked for email again (FIX-123), so what a list said about their addresses is over.
"use strict";
const { newId } = require("../shared/newId");
const COLS = { doNotContact: "do_not_contact", doNotSolicit: "do_not_solicit", doNotMail: "do_not_mail", doNotEmail: "do_not_email", optOut: "do_not_email", doNotCall: "do_not_call" };
const MARKS = [...new Set(Object.values(COLS))];
const lc = v => String(v || "").trim().toLowerCase();

const peopleAt = async (query, orgId, ids) => ids.length ? await query("SELECT id, name, is_client, LOWER(TRIM(email)) AS e, deleted_at IS NULL AS live FROM donors WHERE org_id=? AND id = ANY(?::text[]) AND erased_at IS NULL", [orgId, ids]) : [];

async function keepAddresses({ run }, { orgId, importId, list, fileName, who }) {
  const rows = list.filter(a => a.keep);
  for (let k = 0; k < rows.length; k += 500) {
    const b = rows.slice(k, k + 500).map(a => { const on = new Set(Object.keys(a.comms).map(x => COLS[x]));
      return [newId("kam"), orgId, lc(a.email), ...MARKS.map(c => on.has(c)), importId, String(fileName).slice(0, 200), who.id, who.name]; });
    await run(`INSERT INTO kept_address_marks (id, org_id, email, ${MARKS.join(", ")}, import_id, file_name, created_by, created_by_name)
      VALUES ${b.map(r => `(${r.map(() => "?").join(",")})`).join(",")} ON CONFLICT (org_id, email, import_id) DO NOTHING`, b.flat());
  }
  return rows.length;
}
const forget = (run, orgId, importId) => run("DELETE FROM kept_address_marks WHERE org_id=? AND import_id=?", [orgId, importId]);
const holdBack = (run, orgId, importId) => run("UPDATE kept_address_marks SET staged = true WHERE org_id=? AND import_id=?", [orgId, importId]);
// "Preview first" was accepted. Somebody typed in with one of its emails while it waited was not marked then, so they are now.
async function acceptKept(orgId, importId) {
  const { withTransaction, queryTx } = require("../../db"), PEOPLE = require("./importPeople");
  return withTransaction(async client => {
    const q = (s, a) => queryTx(client, s, a);
    if (!(await q("UPDATE kept_address_marks SET staged = false WHERE org_id = ? AND import_id = ? AND staged RETURNING id", [orgId, importId])).length) return [];
    await PEOPLE.mark(q, importId);
    return (await q(`UPDATE donors d SET ${MARKS.map(c => `${c} = COALESCE(d.${c}, false) OR k.${c}`).join(", ")}, updated_at = NOW() FROM kept_address_marks k
        WHERE k.org_id = ? AND k.import_id = ? AND d.org_id = k.org_id AND LOWER(TRIM(d.email)) = k.email AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.is_client IS NOT TRUE
          AND (${MARKS.map(c => `(k.${c} AND d.${c} IS NOT TRUE)`).join(" OR ")}) RETURNING d.id`, [orgId, importId])).map(r => r.id);
  });
}
// What a list said about an address nobody has yet. Somebody on file has their own marks, and those decide.
async function keptFlags(query, orgId, emails) {
  const rows = emails.length ? await query(`SELECT email, bool_or(do_not_contact) AS dnc, bool_or(do_not_email) AS dne, bool_or(do_not_solicit) AS dns FROM kept_address_marks
      WHERE org_id = ? AND email = ANY(?::text[]) AND NOT staged GROUP BY email`, [orgId, emails.map(lc)]) : [];
  return new Map(rows.map(({ email, ...f }) => [email, f]));
}
const askedAgain = (q, orgId, emails) => q("UPDATE kept_address_marks SET do_not_email = false WHERE org_id = ? AND email = ANY(?::text[]) AND do_not_email RETURNING id", [orgId, emails.map(lc)]);
module.exports = { MARKS, peopleAt, keepAddresses, forget, holdBack, acceptKept, keptFlags, askedAgain };
