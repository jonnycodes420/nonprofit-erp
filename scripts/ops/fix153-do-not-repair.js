#!/usr/bin/env node
// scripts/ops/fix153-do-not-repair.js · FIX-153. PEOPLE AN IMPORT MARKED WRONG BEFORE THIS BUILD.
//
// Until FIX-153 a "Do Not Solicit" column marked somebody Do not contact, and a cell that said "DNC" marked nobody.
//   A. May be marked too much: Do not contact is on, and every import line Steward kept about it is a "do not solicit". Left out:
//      anybody whose lines or kept fields name a real do not contact, or whose mark was set again later. Anybody merged with a record
//      that had the mark is listed apart, because the mark may be the other record's. THESE ARE PEOPLE TO ASK ABOUT, NOT PEOPLE WHO ARE
//      WRONG: a second file, or a note beside the column, that also said do not contact left no trace once the mark was on.
//      Somebody whose kept field does say do not contact is counted apart: the mark is right, and do not solicit is added beside it.
//   B. Not marked, and the file's words are still here: a field an import kept ("DNS", "Do Not Contact") whose cell now reads as a
//      mark. Left out: anybody who has had that mark taken off since.
//   C. Can't be found: the cell wasn't kept. It says what to do.
// It only ever ADDS a mark. It never takes Do not contact off: somebody may rely on it, so a person decides that.
//
// FOR JONATHAN; NOTHING RUNS IT. Read only unless --apply is given: the session is set read-only first. It prints organization ids,
// counts and record ids: no names, no cells. --apply writes through scripts/lib/prodGuard's writerDbUrl (a remote database needs
// --i-know-this-is-prod): do not solicit for A, the mark the field names for B, stamped 'system:fix153-repair', with one timeline
// line each. A second run finds nothing. org_creo and the demo are left out. --org=<id> does one organization.
//
//   DATABASE_URL=… node scripts/ops/fix153-do-not-repair.js [--org=<id>]
//   DATABASE_URL=… node scripts/ops/fix153-do-not-repair.js --apply [--org=<id>] [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { LIVE } = require("../../shared/numbers/money");
const { FLAG_COLUMNS, COMM_WORDS } = require("../../server/imports/personMarks");

const WHO = "system:fix153-repair", WHO_NAME = "Steward (FIX-153 repair)";
const COLUMN = Object.fromEntries(FLAG_COLUMNS.filter(([k]) => /^doNot/.test(k)));   // doNotSolicit -> do_not_solicit, and the other four
const C_LINE = 'People whose cell said "DNC" or "Do not contact" can\'t be listed. Import that file again, and read the preview first. It adds the marks to the people it finds in Steward.';
const ORGS = `o.id NOT IN ('org_creo', 'org_b72demo') AND COALESCE(o.org_kind, '') <> 'demo' AND ($1::text IS NULL OR o.id = $1)`;

// Everybody Do not contact with at least one import line that says why. `set_later`: the mark was put on again after the last line.
const A_SQL = `
  WITH lines AS (
    SELECT i.org_id, i.donor_id, MAX(i.created_at) AS last_at, jsonb_agg(jsonb_build_object('h', i.metadata ->> 'header', 'v', i.metadata ->> 'value')) AS said
      FROM interactions i WHERE i.metadata ->> 'preference' = 'doNotContact' AND i.metadata ->> 'kind' = 'preference' GROUP BY 1, 2)
  SELECT d.org_id, d.id, l.said,
         EXISTS (SELECT 1 FROM person_changes p WHERE p.org_id = d.org_id AND p.donor_id = d.id AND p.created_at > l.last_at AND p.after ->> 'do_not_contact' = 'true') AS set_later,
         EXISTS (SELECT 1 FROM donor_merges m WHERE m.org_id = d.org_id AND m.kept_id = d.id AND m.undone_at IS NULL
                   AND (m.kept_before ->> 'do_not_contact' = 'true' OR m.merged_before ->> 'do_not_contact' = 'true')) AS merged
    FROM donors d JOIN orgs o ON o.id = d.org_id JOIN lines l ON l.org_id = d.org_id AND l.donor_id = d.id
   WHERE ${ORGS} AND ${LIVE("d")} AND d.do_not_contact AND NOT COALESCE(d.do_not_solicit, false) ORDER BY d.org_id, d.id`;

const B_FIELDS = `SELECT f.org_id, f.key, f.label FROM custom_field_defs f JOIN orgs o ON o.id = f.org_id
   WHERE ${ORGS} AND f.entity = 'donor' AND f.created_source LIKE 'import:%' ORDER BY f.org_id, f.key`;
// one field of one organization: what each person holds, their marks, and the marks somebody has taken off
const B_SQL = `
  SELECT d.id, d.custom_fields ->> $2 AS cell, ${Object.values(COLUMN).map(c => `COALESCE(d.${c}, false) AS ${c}`).join(", ")},
         ARRAY(SELECT DISTINCT k FROM person_changes p, UNNEST($3::text[]) k
                WHERE p.org_id = d.org_id AND p.donor_id = d.id AND p.before ->> k = 'true' AND p.after ? k AND COALESCE(p.after ->> k, 'false') <> 'true') AS taken_off
    FROM donors d WHERE d.org_id = $1 AND ${LIVE("d")} AND COALESCE(d.custom_fields ->> $2, '') <> '' ORDER BY d.id`;

async function plan(c, org) {
  const { doNotHeader, marksNamed, readDoNot } = await import("../../shared/doNotWords.js");
  const { truthy } = await import("../../shared/sheetRead/plan.js");
  // A line is "do not solicit only" when that is all its column or its cell says.
  const asksOnly = ({ h, v }) => {
    const named = marksNamed(v), head = doNotHeader(h);
    return !named.includes("doNotContact") && (head ? head === "doNotSolicit" : named.includes("doNotSolicit"));
  };
  // B first: a kept "Do Not Contact" field that says so is also the reason a person on list A is rightly marked
  const a = [], both = [], apart = [], b = [], reallySaid = new Set();
  for (const f of (await c.query(B_FIELDS, [org])).rows) {
    const mark = doNotHeader(f.label);
    if (!mark) continue;
    for (const r of (await c.query(B_SQL, [f.org_id, f.key, Object.values(COLUMN)])).rows) {
      for (const m of readDoNot(mark, r.cell, truthy(r.cell) === true).marks) {
        if (m === "doNotContact") reallySaid.add(r.id);
        if (r[COLUMN[m]] || r.taken_off.includes(COLUMN[m]) || b.some(x => x.id === r.id && x.mark === m)) continue;
        b.push({ org_id: f.org_id, id: r.id, mark: m, header: f.label, value: r.cell });
      }
    }
  }
  for (const r of (await c.query(A_SQL, [org])).rows) {
    if (r.set_later || !r.said.every(asksOnly)) continue;
    if (r.merged) { apart.push(r); continue; }
    (reallySaid.has(r.id) ? both : a).push({ org_id: r.org_id, id: r.id, mark: "doNotSolicit", header: r.said[0].h, value: r.said[0].v });
  }
  return { a, both, apart, b };
}

function print(title, rows, words) {
  console.log(title);
  const by = new Map();
  for (const r of rows) { const k = `${r.org_id}  ${words(r)}`; by.set(k, [...(by.get(k) || []), r.id]); }
  for (const [k, ids] of by) console.log(`  ${k}${ids.length} (${ids.join(", ")})`);
  if (!rows.length) console.log("  none");
  console.log("");
}

async function write(c, rows) {
  let n = 0;
  for (const r of rows) {
    const col = COLUMN[r.mark], words = COMM_WORDS[r.mark];
    // The first words are how the person's own history knows who changed them (server/db/changeActor.js).
    const done = await c.query(`/*steward who=${WHO} row= */ UPDATE donors SET ${col} = true, updated_at = NOW()
        WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL AND erased_at IS NULL AND COALESCE(${col}, false) = false RETURNING id`, [r.id, r.org_id]);
    if (!done.rowCount) continue;
    n++;
    await c.query(`INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by, logged_by_name, metadata)
        SELECT 'int_' || LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 20), o.id, $2, 'note', $3, steward_day_in(o.timezone), $4, $5, $6::jsonb FROM orgs o WHERE o.id = $1`,
      [r.org_id, r.id, `${words}. From a file you imported before: "${r.header}": ${String(r.value).slice(0, 200)}.`, WHO, WHO_NAME, JSON.stringify({ source: "fix153-repair", kind: "mark-added", mark: r.mark })]);
    await c.query(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, before_fields, after_fields, summary)
        VALUES ('aud_' || LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 20), $1, $2, $3, 'system', 'added a mark an import missed', 'donor', $4, jsonb_build_object($5::text, false), jsonb_build_object($5::text, true), $6)`,
      [r.org_id, WHO, WHO_NAME, r.id, col, `Marked ${words}, as a file imported before says`]);
  }
  return n;
}

async function main() {
  const apply = process.argv.includes("--apply"), org = (process.argv.find(x => x.startsWith("--org=")) || "").slice(6) || null;
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("Set DATABASE_URL."); process.exit(1); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(url)}`);
    console.log(apply ? "MODE: APPLY\n" : "MODE: READ ONLY (no writes)\n");
    if (!apply) await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    await c.query("BEGIN");
    const { a, both, apart, b } = await plan(c, org);
    print("A. People to ask about: Do not contact is on, and every line Steward kept from an import says do not solicit. Another file or a note\n   may have said do not contact too, and that left no line, so this list doesn't say the mark is wrong (organization, people, record ids):", a, () => "");
    if (both.length) print("   Rightly marked: a field the import kept says do not contact as well. Leave Do not contact on; do not solicit is missing:", both, () => "");
    if (apart.length) print("   Left for a person to check: the same, but merged with a record that was marked too:", apart, () => "");
    print("B. Not marked, and a field an import kept says so (organization, mark, people, record ids):", b, r => `${COMM_WORDS[r.mark]}  `);
    console.log(`C. ${C_LINE}\n`);
    const n = apply ? await write(c, [...a, ...both, ...b]) : 0;
    await c.query("COMMIT");
    console.log(apply ? `Applied: ${n} marks added. No mark was taken off.` : "Nothing was changed.");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
