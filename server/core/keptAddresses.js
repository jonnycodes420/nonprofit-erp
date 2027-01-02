// server/core/keptAddresses.js · FIX-189. WHAT A LIST SAID ABOUT AN ADDRESS NOBODY HAS YET (kept_address_marks).
//
// The one reader and writer of that table outside the database itself, which puts the marks on whoever is added with the address
// later, whatever door they come by (server/db/changes/2027-01-02-fix189.js). Who an address belongs to, as a file is read, is
// server/imports/addressMarks.js.
//
//   · keepAddresses: the import's write. Undo forgets them; "Preview first" holds them back until acceptKept.
//   · markLate: whoever was added with one of them while the file was being saved. The import asks straight after its commit.
//   · peopleAt: the records an address may belong to, as the import's preview needs them.
//   · keptFlags: what donorMailDecision asks for an address nobody on file has. A read that fails is thrown, and nothing is sent.
//   · marksHeld, keptBy: what these people, and this import's kept emails, hold now.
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
// Somebody added with one of its emails before the emails counted: while the file was being saved, or while "Preview first" waited. The
// database asks the same of them as of somebody added since (the marks, the timeline line and the row Undo reads; never a client, nor
// a mark taken off since the import began), so the rule is in one place.
async function onListNow(q, orgId, importId) {
  await q("SELECT set_config('steward.ask_lists', 'on', true)", []);
  const at = c => `SELECT d.id FROM kept_address_marks k JOIN donors d ON d.org_id = k.org_id AND LOWER(TRIM(d.${c})) = k.email
      WHERE k.org_id = ? AND k.import_id = ? AND NOT k.staged AND d.deleted_at IS NULL AND d.erased_at IS NULL AND (${MARKS.map(m => `(k.${m} AND d.${m} IS NOT TRUE)`).join(" OR ")})`;
  const marked = await q(`UPDATE donors SET email = email WHERE org_id = ? AND id IN (${at("email")} UNION ${at("email2")}) RETURNING id, list_marks_at = NOW() AS now`, [orgId, orgId, importId, orgId, importId]);
  await q("SELECT set_config('steward.ask_lists', '', true)", []);
  return marked.filter(r => r.now).map(r => r.id);
}
const inOne = fn => { const { withTransaction, queryTx } = require("../../db"); return withTransaction(client => fn((s, a) => queryTx(client, s, a))); };
const markLate = (orgId, importId) => inOne(q => onListNow(q, orgId, importId));
// "Preview first" was accepted: its emails count from now.
const acceptKept = (orgId, importId) => inOne(async q =>
  (await q("UPDATE kept_address_marks SET staged = false WHERE org_id = ? AND import_id = ? AND staged RETURNING id", [orgId, importId])).length ? onListNow(q, orgId, importId) : []);
// What a list said about an address nobody has yet. Somebody on file has their own marks, and those decide.
async function keptFlags(query, orgId, emails) {
  const rows = emails.length ? await query(`SELECT email, bool_or(do_not_contact) AS dnc, bool_or(do_not_email) AS dne, bool_or(do_not_solicit) AS dns FROM kept_address_marks
      WHERE org_id = ? AND email = ANY(?::text[]) AND NOT staged GROUP BY email`, [orgId, emails.map(lc)]) : [];
  return new Map(rows.map(({ email, ...f }) => [email, f]));
}
const askedAgain = (q, orgId, emails) => q("UPDATE kept_address_marks SET do_not_email = false WHERE org_id = ? AND email = ANY(?::text[]) AND do_not_email RETURNING id", [orgId, emails.map(lc)]);
// FIX-194: a workbook's receipt counts from what was saved.
const marksHeld = async (q, orgId, ids) => (ids.length ? q(`SELECT id, ${MARKS.join(", ")} FROM donors WHERE org_id = ? AND id = ANY(?::text[])`, [orgId, ids]) : []);
const keptBy = (q, orgId, importId) => q(`SELECT email, ${MARKS.join(", ")} FROM kept_address_marks WHERE org_id = ? AND import_id = ?`, [orgId, importId]);
module.exports = { MARKS, marksHeld, keptBy, peopleAt, keepAddresses, forget, holdBack, markLate, acceptKept, keptFlags, askedAgain };
