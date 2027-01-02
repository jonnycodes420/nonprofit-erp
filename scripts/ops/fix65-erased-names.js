#!/usr/bin/env node
// FIX-65 item 1 · ROWS THAT STILL CARRY AN ERASED PERSON'S NAME, FROM BEFORE FIX-65.
//
// From FIX-65 the erasure itself rewrites every task title and note, Thread step and activity line that names the
// person to "an erased person", and gives each audit row that names them a redacted copy (server/erasure/eraseWords.js).
// People erased before that left their name in those rows. The erasure took the name off their record, so this finds it
// where it can still be read, and the rows that point at them by id:
//   named        the name an audit row wrote before FIX-12 (the person's own row, its label), for each erased person;
//                then every task, Thread step, activity line and audit row in their org that holds it
//   linked       audit rows about a task, step or note whose record names the erased person by id (the row a title
//                like "Send personal thank-you to <name>" was written on). Without the name, the whole label reads
//                "A task about an erased person", and its title and note words go the same way
// Nothing is deleted, and the audit log is never written to except one row per org saying what this did.
//
// Dry run by default, in one READ ONLY transaction. --apply runs in one transaction, by `system:fix-65`, through
// prodGuard.writerDbUrl (a remote database also needs --i-know-this-is-prod). Prints org ids, row ids and counts, never a
// name. Skips org_creo and org_b72demo. Running it twice finds nothing the second time. Jonathan runs it on prod
// (docs/needs-jonathan/FIX-65.md); never at deploy.
//
// Usage:
//   node scripts/ops/fix65-erased-names.js                          # every org, dry run
//   node scripts/ops/fix65-erased-names.js --org=<org_id>
//   node scripts/ops/fix65-erased-names.js --org=<org_id> --apply [--i-know-this-is-prod]
"use strict";
const crypto = require("crypto");
const { Pool } = require("pg");
const EW = require("../../server/erasure/eraseWords");
const TEXT = EW.TEXT.filter(([t]) => ["tasks", "threads", "interactions", "imports"].includes(t));   // the tables this was for (FIX-241 made the list longer)

const SKIP_ORGS = ["org_creo", "org_b72demo"];
const ACTOR = { id: "system:fix-65", name: "Steward (erased names)" };
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const PERSON = "^(donor|person|people|contact|member|volunteer)s?$";
const WORK = { task: "A task", tasks: "A task", thread: "A Thread step", threads: "A Thread step", interaction: "A note", interactions: "A note", note: "A note" };
const WORDS_KEYS = ["title", "notes", "note", "label", "next_step_label", "draft_note", "outcome"];

// Each erased person whose old name an audit row still holds.
const NAMED = `SELECT DISTINCT d.org_id, d.id, COALESCE(NULLIF(a.entity_label, ''), a.after_fields->>'name', a.before_fields->>'name') AS name
   FROM donors d JOIN fin_audit_log a ON a.org_id = d.org_id AND a.entity_id = d.id
  WHERE d.erased_at IS NOT NULL AND a.entity_type ~* '${PERSON}'
    AND COALESCE(NULLIF(a.entity_label, ''), a.after_fields->>'name', a.before_fields->>'name') IS NOT NULL
    AND COALESCE(NULLIF(a.entity_label, ''), a.after_fields->>'name', a.before_fields->>'name') NOT IN ('Erased person', '[person]')
    AND NOT (d.org_id = ANY($1)) AND ($2::text IS NULL OR d.org_id = $2) ORDER BY d.org_id, d.id`;
const LINKED = `SELECT a.org_id, a.id, a.entity_type FROM fin_audit_log a
   JOIN donors d ON d.org_id = a.org_id AND d.id = COALESCE(a.after_fields->>'donor_id', a.before_fields->>'donor_id', a.changes->'record'->>'donor_id', a.changes->>'donor_id')
  WHERE d.erased_at IS NOT NULL AND a.entity_type IN ('task', 'tasks', 'thread', 'threads', 'interaction', 'interactions', 'note')
    AND (a.entity_label IS NOT NULL OR a.after_fields IS NOT NULL OR a.before_fields IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM fin_audit_redactions r WHERE r.audit_id = a.id)
    AND NOT (a.org_id = ANY($1)) AND ($2::text IS NULL OR a.org_id = $2) ORDER BY a.org_id, a.id`;

// What each name is still in: rows by table, and audit rows with no redacted copy that name it.
async function rowsNaming(client, orgId, p) {
  const found = [];
  for (const [table, cols, json] of TEXT) {
    const where = [...cols.map(c => `${c} ~* $2`), ...json.map(c => `${c}::text ~* $2`)].join(" OR ");
    const r = await client.query(`SELECT id FROM ${table} WHERE org_id = $1 AND (${where}) ORDER BY id`, [orgId, p]);
    for (const x of r.rows) found.push({ table, id: x.id });
  }
  const a = await client.query(`SELECT a.id FROM fin_audit_log a LEFT JOIN fin_audit_redactions r ON r.audit_id = a.id
     WHERE a.org_id = $1 AND CASE WHEN r.audit_id IS NULL THEN (a.entity_label ~* $2 OR a.summary ~* $2 OR a.changes::text ~* $2 OR a.before_fields::text ~* $2 OR a.after_fields::text ~* $2)
                                  ELSE (r.entity_label ~* $2 OR r.summary ~* $2 OR r.changes::text ~* $2 OR r.before_fields::text ~* $2 OR r.after_fields::text ~* $2) END
     ORDER BY a.id`, [orgId, p]);
  for (const x of a.rows) found.push({ table: "fin_audit_log", id: x.id });
  return found;
}

async function scan(client, orgId = null) {
  const named = [];
  for (const d of (await client.query(NAMED, [SKIP_ORGS, orgId])).rows) {
    const p = EW.pattern({ name: d.name }), n = EW.needles({ name: d.name });
    if (!p || !n.length) continue;
    const rows = await rowsNaming(client, d.org_id, p);
    if (rows.length) named.push({ org_id: d.org_id, donor_id: d.id, pattern: p, needles: n, rows });
  }
  const linked = (await client.query(LINKED, [SKIP_ORGS, orgId])).rows;
  return { named, linked };
}

// Each linked row's copy: the label is the kind of row, and the words a person typed on it read the same.
function linkedCopy(a) {
  const words = `${WORK[a.entity_type] || "A record"} about an erased person`;
  const scrub = o => {
    if (!o || typeof o !== "object") return o;
    if (Array.isArray(o)) return o.map(scrub);
    const out = {};
    for (const [k, v] of Object.entries(o)) out[k] = WORDS_KEYS.includes(k) && typeof v === "string" && v ? words : (v && typeof v === "object" ? scrub(v) : v);
    return out;
  };
  return { entity_label: a.entity_label == null ? null : words, summary: a.summary == null ? null : words,
    changes: scrub(a.changes), before_fields: scrub(a.before_fields), after_fields: scrub(a.after_fields) };
}

async function apply(client, found) {
  const byOrg = new Map();
  const add = (o, k, n) => { const x = byOrg.get(o) || { named: 0, linked: 0 }; x[k] += n; byOrg.set(o, x); };
  for (const n of found.named) {
    let changed = 0;
    const step = async (sql, args) => { const r = await client.query(sql, args); changed += r.rowCount || 0; return r; };
    for (const [table, cols, json] of TEXT) {
      const all = [...cols.map(c => [c, false]), ...json.map(c => [c, true])];
      await step(`UPDATE ${table} SET ${all.map(([c, j]) => j ? `${c} = regexp_replace(${c}::text, $2, '${EW.WORDS}', 'gi')::jsonb` : `${c} = regexp_replace(${c}, $2, '${EW.WORDS}', 'gi')`).join(", ")}
         WHERE org_id = $1 AND (${all.map(([c, j]) => (j ? `${c}::text` : c) + " ~* $2").join(" OR ")})`, [n.org_id, n.pattern]);
    }
    await EW.redactAudit(step, n.org_id, n.pattern, n.needles);
    await EW.privateOff(step, n.org_id, n.donor_id);
    add(n.org_id, "named", changed);
  }
  for (const l of found.linked) {
    const [a] = (await client.query(`SELECT id, org_id, entity_type, entity_label, summary, changes, before_fields, after_fields FROM fin_audit_log WHERE id = $1`, [l.id])).rows;
    const c = linkedCopy(a);
    await client.query(`INSERT INTO fin_audit_redactions (audit_id, org_id, entity_label, summary, changes, before_fields, after_fields)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (audit_id) DO NOTHING`,
      [a.id, a.org_id, c.entity_label, c.summary, JSON.stringify(c.changes ?? null), JSON.stringify(c.before_fields ?? null), JSON.stringify(c.after_fields ?? null)]);
    add(l.org_id, "linked", 1);
  }
  for (const [orgId, n] of byOrg) await client.query(
    `INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, changes, summary, record_count, request_path)
     VALUES ($1,$2,$3,$4,'system','updated','erasure',$5,$6,$7,$3)`,
    ["al_" + crypto.randomBytes(10).toString("hex"), orgId, ACTOR.id, ACTOR.name, JSON.stringify(n),
     `Took erased people's names out of ${n.named} row${n.named === 1 ? "" : "s"}, and read ${n.linked} audit row${n.linked === 1 ? "" : "s"} about them without the words typed on them.`, n.named + n.linked]);
}

async function main() {
  const doIt = process.argv.includes("--apply");
  if (doIt) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  try {
    await client.query(doIt ? "BEGIN" : "BEGIN READ ONLY");   // a dry run writes nothing, and its transaction can't
    const found = await scan(client, arg("org"));
    for (const n of found.named) for (const r of n.rows) console.log(`${n.org_id} named ${r.table} ${r.id}`);
    for (const l of found.linked) console.log(`${l.org_id} linked fin_audit_log ${l.id}`);
    const named = found.named.reduce((t, n) => t + n.rows.length, 0);
    const line = `named ${named}, linked ${found.linked.length}`;
    if (doIt) await apply(client, found);
    await client.query(doIt ? "COMMIT" : "ROLLBACK");
    console.log(doIt ? `applied: ${line}.` : `dry run: ${line}. Nothing was changed. Run with --apply to take them out.`);
  } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; }
  finally { client.release(); await pool.end(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { scan, apply, linkedCopy };
