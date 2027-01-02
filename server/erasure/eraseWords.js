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

// Everything a name could hold that means something in a regex is escaped.
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// `names`: every name they went by, when records merged into them are erased with them (FIX-241). One pass over the rows does all.
const called = ({ name, names }) => [...new Set((names || [name]).map(n => String(n || "").trim().replace(/\s+/g, " ")))].filter(n => n.length >= MIN_NAME && !/^erased person$/i.test(n));
// FIX-241: as a list writes it too ("Vane, Orla"). A quote in a name has a backslash before it where the words are kept as JSON.
const ways = n => { const w = n.split(" "); return w.length > 1 ? [n, `${w[w.length - 1]}, ${w.slice(0, -1).join(" ")}`] : [n]; };
const mails = list => [...new Set((list || []).filter(e => e && String(e).includes("@")).map(e => String(e).trim().toLowerCase()))];
// An address somebody staying has too is theirs as well, so it isn't taken out of other people's words (`shared`, family.js).
const own = ({ emails, shared }) => mails(emails).filter(e => !(shared && shared.has(e)));

// A letter or digit, as the database writes it and as JavaScript does; the rest of a pattern is the same in both.
const PG = { word: "[[:alnum:]_]", letter: "[[:alpha:]]" }, JS = { word: "[\\p{L}\\p{N}_]", letter: "\\p{L}" };
const JOINS = new Set(["and", "or", "the", "mr", "mrs", "ms", "miss", "dr", "rev", "for", "from", "with", "by"]);
// The word right before and right after one name inside the longer names of people staying ("Mary" Ann Lee, Ann Lee "Porter"): where one of
// them stands beside the name, it is that other person's. Two names joined by "and" are two people.
function beside(way, near) {
  const before = new Set(), after = new Set(), at = new RegExp(`(?<![\\p{L}\\p{N}_])${esc(way)}(?![\\p{L}\\p{N}_])`, "iu");
  for (const l of (near || []).flatMap(n => ways(String(n || "").trim().replace(/\s+/g, " ")))) {
    const m = at.exec(l); if (!m) continue;
    const b = /([\p{L}\p{N}_'.]+)[\s-]+$/u.exec(l.slice(0, m.index)), a = /^,?[\s-]+([\p{L}\p{N}_']+)/u.exec(l.slice(m.index + m[0].length));
    if (b && !JOINS.has(b[1].toLowerCase().replace(/\./g, ""))) before.add(esc(b[1]));
    if (a && !JOINS.has(a[1].toLowerCase())) after.add(esc(a[1]));
  }
  return { before: [...before], after: [...after] };
}
// What finds them in words. A name only whole, and never as a part of somebody else's longer one; an address only whole: ann@x.org is not
// joann@x.org, nor ann@x.org.au. `as`: "name" for a column that holds one name and nothing else, where another word beside it makes it another
// name; "joined" for their name beside somebody else's ("Bea and Orla Vane").
const GAP = "(?:\\s|\\\\[nrt])+";   // a line break inside JSON is a backslash and a letter
function pattern(who = {}, { as = "words", js = false } = {}) {
  const { word, letter } = js ? JS : PG, parts = [], escaped = "(?<=\\\\[nrtbf])";
  for (const n of called(who).flatMap(ways)) {
    const { before, after } = beside(n, who.near), body = esc(n).replace(/"/g, "\\\\?\"").replace(/ /g, GAP);
    const left = /^[\p{L}\p{N}_]/u.test(n) ? `(?:(?<!${word})|${escaped})` : "", right = /[\p{L}\p{N}_]$/u.test(n) ? `(?!${word})(?!-${letter})` : "";
    const other = `${before.length ? `(?<!(?<!${word})(?:${before.join("|")})[\\s-]+)` : ""}`, more = after.length ? `(?!,?[\\s-]+(?:${after.join("|")})(?!${word}))` : "";
    const whole = `${left}${other}${body}${right}${more}`;
    if (as === "words") parts.push(whole);
    if (as === "name") parts.push(`(?<=(?:^|[,;&/(+]|(?<!${word})(?:${[...JOINS].join("|")})[.]?)\\s*)${whole}(?=\\s*(?:$|[,;&/)(+]|(?:and|or|family|household)(?!${word})))`);
    if (as === "joined") parts.push(`(?<=(?:[&/+]|(?<!${word})(?:and|or))\\s*)${whole}`, `${whole}(?=\\s*(?:[&/+]|(?:and|or)(?!${word})))`);
  }
  for (const e of own(who)) parts.push(`(?:(?<!${word})(?<!${word}[.'+%-])|${escaped})${esc(e)}(?!${word})(?!-${word})(?![.]${word})`);
  return parts.length ? `(${parts.join("|")})` : null;
}

// What a row has to hold before the pattern is tried on it: the name's longest word and each address, lowercased. A
// plain substring test over the row's words is a third of the regex's cost, and the regex then runs on almost nothing
// (an org of 30,000 donors with a million audit rows: about three seconds, inside the erasure). "Bo Li" has no longer word than "bo".
function needles(who = {}) {
  const longest = n => n.toLowerCase().split(/[\s"\\]+/).filter(Boolean).sort((a, b) => b.length - a.length)[0];
  return [...new Set([...called(who).map(longest).filter(Boolean), ...own(who)])];
}
// SQL true when any needle is in the row's words ($3, text[], as like() makes them), and only then when `named`, the pattern, is too. The
// CASE keeps that order: left to itself the database tries the pattern first, on every row.
const like = n => n.map(x => `%${x.replace(/[\\%_]/g, "\\$&")}%`);
const holds = (exprs, named) => `CASE WHEN lower(concat_ws(' ', ${exprs.join(", ")})) LIKE ANY ($3::text[]) THEN (${named}) ELSE FALSE END`;

// Where somebody else's rows hold free text: [table, text columns, jsonb columns], from the one list (FIX-241).
const LIST = require("./personTables");
const TEXT = Object.entries(LIST.WORDS).map(([table, [text, json]]) => [table, text, json]);
const swap = (col, json, n = "$2") => json ? `regexp_replace(${col}::text, ${n}, '${WORDS}', 'gi')::jsonb` : `regexp_replace(${col}, ${n}, '${WORDS}', 'gi')`;
const names = (col, json) => (json ? `${col}::text` : col) + " ~* $2";
// A column that says who the row's OWN person is ("whose", the third part of WORDS) is that person's name, whoever else has the same one: it
// changes on a row that is theirs, on a row tied to nobody only when the name is all there is, and on nobody else's. The name somebody
// staying had before, on their own History or on the split of a couple's record, still loses the other half of "Bea and Orla Vane".
const LIVING = by => `${by} IS NOT NULL AND ${by} <> ALL($4::text[])`;
function write(col, json, whose = {}) {
  const by = whose[col];
  if (!by) return swap(col, json);
  if (json) return `CASE WHEN ${LIVING(by)} AND ${col} ? 'name' THEN ${swap(`(${col} - 'name')`, true)} || jsonb_build_object('name', CASE WHEN jsonb_typeof(${col} -> 'name') = 'string'
      THEN to_jsonb(${swap(`(${col} ->> 'name')`, false, "$6")}) ELSE ${col} -> 'name' END) ELSE ${swap(col, true)} END`;
  const [owner, made] = by.split("|");   // `made`: the other half of a couple, when their record was split
  return `CASE WHEN ${owner} = ANY($4::text[])${made ? ` OR ${made} = ANY($4::text[])` : ""} THEN ${swap(col)} WHEN ${owner} IS NULL THEN ${swap(col, false, "$5")} ELSE ${made ? swap(col, false, "$6") : col} END`;
}

// The audit columns a redacted copy holds. Text, then jsonb.
const AUDIT_TEXT = ["entity_label", "summary"], AUDIT_JSON = ["changes", "before_fields", "after_fields"];
const auditNames = alias => [...AUDIT_TEXT.map(c => `${alias}.${c} ~* $2`), ...AUDIT_JSON.map(c => `${alias}.${c}::text ~* $2`)].join(" OR ");
const auditSwap = (alias, c, json) => json ? `regexp_replace(${alias}.${c}::text, $2, '${WORDS}', 'gi')::jsonb` : `regexp_replace(${alias}.${c}, $2, '${WORDS}', 'gi')`;

// `step(sql, args)` is the erasure's own (a savepoint each; a table not on this database is passed over). Returns the
// rows it changed, by table. Runs after the erasure's deletes, so only somebody else's rows are left to change.
async function takeOut(step, orgId, who) {
  const p = pattern(who), n = needles(who), ids = [].concat(who.id || []);
  if (!p || !n.length) return {};
  const out = {}, whole = { $5: pattern(who, { as: "name" }), $6: pattern(who, { as: "joined" }) };
  const change = async (table, cols, json, whose, ofOrg) => {
    const all = [...cols.map(c => [c, false]), ...json.map(c => [c, true])], sets = all.map(([c, j]) => `${c} = ${write(c, j, whose)}`).join(", ");
    // Only the values this statement speaks of, and in its own numbers.
    const args = [orgId, p, like(n)]; let sql = `UPDATE ${table} SET ${sets} WHERE ${ofOrg} AND ${holds(all.map(([c, j]) => j ? `${c}::text` : c), all.map(([c, j]) => names(c, j)).join(" OR "))}`;
    for (const [mark, v] of [["$4", ids], ["$5", whole.$5], ["$6", whole.$6]]) if (sql.includes(mark)) sql = sql.replaceAll(mark, `$${args.push(v)}`);
    out[table] = (await step(sql, args)).rowCount || 0;
  };
  for (const [table, [cols, json, whose]] of Object.entries(LIST.WORDS)) await change(table, cols, json, whose, "org_id = $1");
  for (const [table, [up, by, cols, json]] of Object.entries(LIST.UNDER)) await change(table, cols, json, {}, `${by} IN (SELECT id FROM ${up} WHERE org_id = $1)`);
  // The log's rows about them say an address of theirs wherever it stands, also one somebody else has.
  const log = { ...who, shared: null };
  out.audit = await redactAudit(step, orgId, pattern(log), needles(log));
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
     WHERE r.org_id = $1 AND ${holds(auditWords("r"), auditNames("r"))}`, [orgId, p, like(n)]);
  const first = await step(`INSERT INTO fin_audit_redactions (audit_id, org_id, ${[...AUDIT_TEXT, ...AUDIT_JSON].join(", ")})
     SELECT a.id, a.org_id, ${[...AUDIT_TEXT.map(c => auditSwap("a", c, false)), ...AUDIT_JSON.map(c => auditSwap("a", c, true))].join(", ")}
       FROM fin_audit_log a
      WHERE a.org_id = $1 AND ${holds(auditWords("a"), auditNames("a"))} AND NOT EXISTS (SELECT 1 FROM fin_audit_redactions r WHERE r.audit_id = a.id)
     ON CONFLICT (audit_id) DO NOTHING`, [orgId, p, like(n)]);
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

// FIX-241: the same question of words in hand. Whose line it is in a file is fileLines.js's to say.
function finder(who = {}) {
  const p = pattern(who, { js: true }), re = p && new RegExp(p, "iu"), all = p && new RegExp(p, "giu"), n = needles(who);
  const inside = called(who).flatMap(ways).map(w => new RegExp(`(?<!${JS.word})${esc(w)}(?!${JS.word})`, "iu"));
  return { whole: name => inside.some(r => r.test(name)),   // is one of their names a part of this one, hyphens too
    emails: own(who), near: text => { const t = String(text).toLowerCase(); return n.some(x => t.includes(x)); },   // worth a closer look
    names: text => !!re && re.test(String(text == null ? "" : text)), swap: text => (all ? String(text).replace(all, WORDS) : text) };
}

module.exports = { WORDS, finder, pattern, needles, takeOut, redactAudit, privateOff, overlay, TEXT };
