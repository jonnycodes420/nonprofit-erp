// server/erasure/eraseWords.js · FIX-65 item 1. AN ERASED PERSON'S NAME LEAVES THE WORDS OTHER ROWS WROTE ABOUT THEM.
//
// erasePerson (server/donors/personData.js) deletes the work and the activity that are theirs (a task, a Thread step, a
// note with their donor_id). What it left was the same name typed into rows that belong to somebody else, or to nobody:
// "Ask Orrin to introduce <name>" on Orrin's task, "Call <name> about the gala" on a task with no person, a note on a
// household partner. And the audit log, which is append-only (a trigger refuses UPDATE), kept every task's title as it
// was written: "Send personal thank-you to <name>" (SIGNALS-1, OPEN).
//
// The rule: inside the erasure's own transaction, while the name is still known, every task title and note, Thread step,
// activity line and what an import's Undo said in the org that names them is rewritten to say "an erased person" (WORDS). The audit rows that name
// them are not touched; each gets a redacted copy in fin_audit_redactions, and every reader of the log reads through it
// (middleware/auditTrail.js resolveAuditNames, and the log's search). A name is matched whole and case-insensitively,
// spaces as any run of spaces; their email addresses are matched too. A first name alone is not: "Call Wrenna" can't be
// told from somebody else called Wrenna. Rows from before this build: scripts/ops/fix65-erased-names.js (dry run).
"use strict";

const WORDS = "an erased person";
const MIN_NAME = 3;   // a stored name shorter than this would match inside ordinary words

// Postgres ARE: \m and \M are the start and end of a word. Everything a name could hold that means something in a regex
// is escaped.
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// `names`: every name they went by, when records merged into them are erased with them (FIX-241). One pass over the rows does all.
const called = ({ name, names }) => [...new Set((names || [name]).map(n => String(n || "").trim().replace(/\s+/g, " ")))].filter(n => n.length >= MIN_NAME && !/^erased person$/i.test(n));
function pattern(who = {}) {
  const parts = [], { emails = [] } = who;
  // a word boundary only where the name starts or ends with a letter or digit ("O'Neil (Jr.)" ends in a bracket)
  for (const n of called(who)) parts.push(`${/^\w/.test(n) ? "\\m" : ""}${esc(n).replace(/ /g, "\\s+")}${/\w$/.test(n) ? "\\M" : ""}`);
  for (const e of emails) if (e && String(e).includes("@")) parts.push(esc(String(e).trim()));
  return parts.length ? `(${parts.join("|")})` : null;
}

// What a row has to hold before the pattern is tried on it: the name's longest word and each address, lowercased. A
// plain substring test over the row's words is a third of the regex's cost, and the regex then runs on almost nothing
// (an org of 30,000 donors with a million audit rows: about three seconds, inside the erasure).
function needles(who = {}) {
  const { emails = [] } = who;
  const longest = n => n.toLowerCase().split(" ").filter(w => w.length >= MIN_NAME).sort((a, b) => b.length - a.length)[0];
  const out = [...new Set(called(who).map(longest).filter(Boolean)), ...emails.filter(e => e && String(e).includes("@")).map(e => String(e).trim().toLowerCase())];
  return out;
}
// SQL true when any needle ($3, text[]) is in the row's words. `exprs` are the row's text expressions.
const holds = exprs => `EXISTS (SELECT 1 FROM unnest($3::text[]) n WHERE strpos(lower(concat_ws(' ', ${exprs.join(", ")})), n) > 0)`;

// Where somebody else's work and activity hold free text: [table, text columns, jsonb columns].
const TEXT = [
  ["tasks", ["title", "notes", "outcome", "snooze_reason", "reassign_note", "closed_reason", "voided_reason"], ["checklist"]],
  ["threads", ["next_step_label", "draft_note", "followon_label", "close_reason"], []],
  ["interactions", ["note"], []],
  ["imports", [], ["undo_state"]],   // FIX-95: what an Undo said names who it kept, or who stayed
];
const swap = (col, json) => json ? `${col} = regexp_replace(${col}::text, $2, '${WORDS}', 'gi')::jsonb`
  : `${col} = regexp_replace(${col}, $2, '${WORDS}', 'gi')`;
const names = (col, json) => (json ? `${col}::text` : col) + " ~* $2";

// The audit columns a redacted copy holds. Text, then jsonb.
const AUDIT_TEXT = ["entity_label", "summary"], AUDIT_JSON = ["changes", "before_fields", "after_fields"];
const auditNames = alias => [...AUDIT_TEXT.map(c => `${alias}.${c} ~* $2`), ...AUDIT_JSON.map(c => `${alias}.${c}::text ~* $2`)].join(" OR ");
const auditSwap = (alias, c, json) => json ? `regexp_replace(${alias}.${c}::text, $2, '${WORDS}', 'gi')::jsonb` : `regexp_replace(${alias}.${c}, $2, '${WORDS}', 'gi')`;

// `step(sql, args)` is the erasure's own (a savepoint each; a table not on this database is passed over). Returns the
// rows it changed, by table. Runs after the erasure's deletes, so only somebody else's rows are left to change.
async function takeOut(step, orgId, who) {
  const p = pattern(who), n = needles(who);
  if (!p || !n.length) return {};
  const out = {};
  for (const [table, cols, json] of TEXT) {
    const all = [...cols.map(c => [c, false]), ...json.map(c => [c, true])];
    const r = await step(`UPDATE ${table} SET ${all.map(([c, j]) => swap(c, j)).join(", ")}
       WHERE org_id = $1 AND ${holds(all.map(([c, j]) => j ? `${c}::text` : c))} AND (${all.map(([c, j]) => names(c, j)).join(" OR ")})`, [orgId, p, n]);
    out[table] = r.rowCount || 0;
  }
  out.audit = await redactAudit(step, orgId, p, n);
  if (who.id) await privateOff(step, orgId, who.id);
  return out;
}

// A copy of a row ABOUT them (their gift, their task, their record) keeps none of the words a person typed on it,
// exactly as the erasure clears them on the record itself (a gift's note, a tribute). Without this the copy would be
// one more place their private words were kept (tests/trust2-erase.test.js §1 found "hospice bequest" in it).
const PRIVATE_KEYS = ["notes", "note", "tribute_name", "quid_pro_quo_desc", "body", "about_them", "story", "message", "dietary",
  "recognition", "description", "subject", "draft_note", "outcome"];
const ABOUT = "COALESCE(a.after_fields->>'donor_id', a.before_fields->>'donor_id', a.changes->'record'->>'donor_id', a.changes->>'donor_id')";
function privateOff(step, orgId, donorId) {
  const off = c => `${c} = CASE WHEN jsonb_typeof(r.${c}) = 'object' THEN r.${c} - $3::text[] ELSE r.${c} END`;   // a stored JSON null is a scalar
  return step(`UPDATE fin_audit_redactions r SET ${off("changes")}, ${off("before_fields")}, ${off("after_fields")}
      FROM fin_audit_log a WHERE a.id = r.audit_id AND r.org_id = $1 AND a.org_id = $1 AND (a.entity_id = ANY($2::text[]) OR ${ABOUT} = ANY($2::text[]))`, [orgId, [].concat(donorId), PRIVATE_KEYS]);
}

// The log stays as it was written. A copy already made (an earlier erasure named in the same row) is redacted again;
// any other row that names them gets its first copy.
const auditWords = alias => [...AUDIT_TEXT.map(c => `${alias}.${c}`), ...AUDIT_JSON.map(c => `${alias}.${c}::text`)];
async function redactAudit(step, orgId, p, n) {
  const again = await step(`UPDATE fin_audit_redactions r SET ${[...AUDIT_TEXT.map(c => `${c} = ${auditSwap("r", c, false)}`), ...AUDIT_JSON.map(c => `${c} = ${auditSwap("r", c, true)}`)].join(", ")}, redacted_at = NOW()
     WHERE r.org_id = $1 AND ${holds(auditWords("r"))} AND (${auditNames("r")})`, [orgId, p, n]);
  const first = await step(`INSERT INTO fin_audit_redactions (audit_id, org_id, ${[...AUDIT_TEXT, ...AUDIT_JSON].join(", ")})
     SELECT a.id, a.org_id, ${[...AUDIT_TEXT.map(c => auditSwap("a", c, false)), ...AUDIT_JSON.map(c => auditSwap("a", c, true))].join(", ")}
       FROM fin_audit_log a
      WHERE a.org_id = $1 AND ${holds(auditWords("a"))} AND (${auditNames("a")}) AND NOT EXISTS (SELECT 1 FROM fin_audit_redactions r WHERE r.audit_id = a.id)
     ON CONFLICT (audit_id) DO NOTHING`, [orgId, p, n]);
  return (again.rowCount || 0) + (first.rowCount || 0);
}

// The read side: each row as its redacted copy says, where there is one. Rows are fin_audit_log rows as read.
async function overlay(query, rows, orgId) {
  const ids = rows.map(r => r.id).filter(Boolean);
  if (!ids.length) return rows;
  const red = await query(`SELECT audit_id, ${[...AUDIT_TEXT, ...AUDIT_JSON].join(", ")} FROM fin_audit_redactions WHERE org_id = ? AND audit_id = ANY(?)`, [orgId, ids])
    .catch(e => { if (e.code === "42P01") return []; throw e; });   // the table is built at boot; never serve a row unread
  if (!red.length) return rows;
  const by = new Map(red.map(r => [r.audit_id, r]));
  const READ_AS = { before_fields: ["before_fields", "before"], after_fields: ["after_fields", "after"], changes: ["changes"], entity_label: ["entity_label"], summary: ["summary"] };
  return rows.map(r => {
    const x = by.get(r.id);
    if (!x) return r;
    const out = { ...r };
    for (const [col, keys] of Object.entries(READ_AS)) for (const k of keys) if (k in out) out[k] = typeof out[k] === "string" && x[col] && typeof x[col] === "object" ? JSON.stringify(x[col]) : x[col];
    return out;
  });
}

module.exports = { WORDS, pattern, needles, takeOut, redactAudit, privateOff, overlay, TEXT };
