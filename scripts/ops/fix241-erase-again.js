#!/usr/bin/env node
// FIX-241 · THE SAME ERASURE, RUN AGAIN FOR SOMEBODY ERASED BEFORE.
//
// For a person erased before server/erasure/personTables.js was the one list. It runs that list again for them and for every record
// merged into them. Nobody knows their name now, so what is looked for by name in other people's words is not looked for, and nobody
// else's words change. The record of the erasure (ER-...) and the day of it stay as they are.
//
// Somebody who was erased and CAME BACK (their record holds details again) may have been put back on purpose. They are counted and never
// touched: the organization is asked.
//
// Dry run by default, in one READ ONLY transaction: counts for each table, organization by organization, and never a name. --apply takes one
// transaction for each person, by `system:fix-241`, through prodGuard.writerDbUrl (a remote database also needs --i-know-this-is-prod).
// Skips org_creo and org_b72demo. Running it twice finds nothing the second time. It deletes data, so it runs only on Jonathan's own yes,
// after they have seen the counts; never at deploy.
//
//   node scripts/ops/fix241-erase-again.js [--org=<org_id>] [--apply [--i-know-this-is-prod]]
"use strict";
const crypto = require("crypto");
const SKIP_ORGS = ["org_creo", "org_b72demo"];
const ACTOR = { id: "system:fix-241", name: "Steward (erased again)" };
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };

const ERASED = `SELECT d.org_id, d.id FROM donors d WHERE d.erased_at IS NOT NULL AND NOT (d.org_id = ANY($1)) AND ($2::text IS NULL OR d.org_id = $2)
   AND NOT EXISTS (SELECT 1 FROM donor_merges m JOIN donors k ON k.id = m.kept_id AND k.org_id = m.org_id WHERE m.org_id = d.org_id AND m.merged_id = d.id AND m.undone_at IS NULL) ORDER BY d.org_id, d.id`;
const CAME_BACK = `SELECT r.org_id, COUNT(DISTINCT d.id)::int AS n FROM erasure_records r JOIN donors d ON d.org_id = r.org_id AND d.id = r.person_id
  WHERE d.erased_at IS NULL AND NOT (r.org_id = ANY($1)) AND ($2::text IS NULL OR r.org_id = $2) GROUP BY 1 ORDER BY 1`;
// Kept in a place of its own, and what there is of theirs there: table, the rows.
const OWN = [["person_changes", "donor_id = ANY($2::text[])"], ["import_person_changes", "donor_id = ANY($2::text[])"], ["person_signals", "person_id = ANY($2::text[])"],
  ["survey_responses", "donor_id = ANY($2::text[])"], ["volunteer_applications", "person_id = ANY($2::text[])"], ["voice_memos", "jsonb_exists_any(donor_ids, $2::text[])"],
  ["calendar_events", "person_ids && $2::text[]"], ["journey_sends", "donor_id = ANY($2::text[]) AND (sent_at IS NULL OR subject IS NOT NULL OR reason IS NOT NULL OR error IS NOT NULL)"],
  ["donor_merges", "(kept_id = ANY($2::text[]) OR merged_id = ANY($2::text[])) AND ((kept_id = ANY($2::text[]) AND kept_before <> '{}'::jsonb) OR (merged_id = ANY($2::text[]) AND merged_before <> '{}'::jsonb))"]];

// Every place on the list with something of theirs in it: { table: rows }. Reads only.
async function left(client, orgId, ids) {
  const T = require("../../server/erasure/personTables"), { TRIGGER } = require("../../server/erasure/everyTable");
  const words = new Map((await client.query(`SELECT c.relname AS t, encode(g.tgargs, 'escape') AS a FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE g.tgname = $1`, [TRIGGER])).rows
    .map(r => { const a = r.a.split("\\000"); return [r.t, { alone: a[2], among: a[3] || a[2] }]; }));
  const out = {}, count = async (t, where) => { const n = (await client.query(`SELECT COUNT(*)::int AS n FROM ${t} t WHERE org_id = $1 AND ${where}`, [orgId, ids])).rows[0].n; if (n) out[t] = n; };
  for (const [t, [rule, by]] of Object.entries(T.PEOPLE)) {
    if (rule === "delete") await count(t, T.theirs(by) + T.gone(t));
    if (T.STAY[t]) await count(t, `${T.theirs(by)} AND ${T.STAY[t][0]} AND concat(before::text, undo::text, sentence) <> ''`);
    if (rule !== "clear") continue;
    // What the database itself would take out of the row if it were saved now: nothing, once it is clean (server/db/changes/*fix283*).
    const w = words.get(t), list = by.endsWith("[]") && `t.${T.listOf(by)[0]} <@ $2::text[]`, clean = x => `to_jsonb(t) || steward_erased_words(to_jsonb(t), '${x.replace(/'/g, "''")}'::jsonb)`;
    if (w) await count(t, `${T.theirs(by, 2, "t")} AND to_jsonb(t) IS DISTINCT FROM ${list ? `(CASE WHEN ${list} THEN ${clean(w.alone)} ELSE ${clean(w.among)} END)` : clean(w.alone)}`);
  }
  for (const [t, where] of OWN) await count(t, where);
  await count("donors", `id = ANY($2::text[]) AND (erased_at IS NULL OR ${T.DONOR_BLANK.map(c => `${c} IS NOT NULL`).join(" OR ")})`);
  return out;
}

// Them, and every record merged into them, erased already or not.
async function idsOf(client, orgId, id) {
  const { queryTx } = require("../../db");
  return [id, ...new Set((await require("../../server/erasure/family").under((s, a) => queryTx(client, s, a), orgId, id)).map(r => r.id))];
}

async function scan(client, orgId = null) {
  const found = [], people = (await client.query(ERASED, [SKIP_ORGS, orgId])).rows;
  for (const p of people) {
    const ids = await idsOf(client, p.org_id, p.id), tables = await left(client, p.org_id, ids);
    if (Object.keys(tables).length) found.push({ ...p, ids, tables });
  }
  return { looked: people.length, found, cameBack: (await client.query(CAME_BACK, [SKIP_ORGS, orgId])).rows };
}

async function eraseAgain(orgId, id) {
  const { withTransaction, queryTx } = require("../../db");
  const WHOSE = require("../../server/core/whoseAddress"), FAMILY = require("../../server/erasure/family"), ROWS = require("../../server/donors/personData"), STORED = require("../../server/erasure/storedAnswers");
  require("../../server/boot/signalReaders");   // where each product's own step is registered
  const forget = async step => { for (const t of ["stored_insights", "stored_insights_parts"]) await step(`DELETE FROM ${t} WHERE org_id = $1`, [orgId]); };
  const done = await withTransaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`merge:${orgId}`]);   // as FAMILY.take does
    const q = (s, a) => queryTx(client, s, a);
    const [there] = await q("SELECT erased_at FROM donors WHERE org_id = ? AND id = ? FOR UPDATE", [orgId, id]);
    if (!there || !there.erased_at || await FAMILY.mergedAway(q, orgId, id)) return null;   // came back, or changed, since it was counted
    const ids = await idsOf(client, orgId, id), tables = await left(client, orgId, ids);
    if (!Object.keys(tables).length) return null;
    const people = (await q("SELECT id, email, email2, household_id, photo_asset_id, do_not_email, do_not_contact FROM donors WHERE org_id = ? AND id = ANY(?::text[]) FOR UPDATE", [orgId, ids])).map(p => ({ ...p, name: null }));
    // An address only they ever had. Anybody else's, and that of somebody who came back, is left alone.
    const all = await WHOSE.everyAddress(q, orgId, ids), owners = await WHOSE.whose(q, orgId, all);
    const theirs = new Set(all.filter(e => owners.has(e) && owners.get(e).every(x => ids.includes(x))));
    const about = { ids, people, known: people, names: [], emails: [...theirs], theirs };
    await FAMILY.keepNo(client, orgId, about);
    const { step, touched } = ROWS.stepsOf(client);
    const { drop } = await ROWS.eraseRows(client, step, orgId, about, { whole: false });
    await step("DELETE FROM person_signals WHERE org_id = $1 AND person_id = ANY($2::text[])", [orgId, ids]);
    await step("DELETE FROM org_summary WHERE org_key = $1", [orgId]);
    await forget(step);
    await STORED.noteErase(client, orgId);
    const n = touched();
    await client.query(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, changes, summary, record_count, request_path)
       VALUES ($1,$2,$3,$4,'system','updated','erasure',$5,$6,$7,$3)`, ["al_" + crypto.randomBytes(10).toString("hex"), orgId, ACTOR.id, ACTOR.name, JSON.stringify(tables),
      `Ran an erasure again for somebody erased before, and took out ${n} row${n === 1 ? "" : "s"}.`, n]);
    return { tables, drop };
  });
  if (!done) return null;
  await STORED.sweep(withTransaction, orgId, forget);
  if (done.drop) await require("../../server/shared/assetStore").purgeExpiredAssets({ orgId }).catch(e => console.error("files, left for the worker's daily pass:", e.message));
  return done;
}

async function main() {
  const doIt = process.argv.includes("--apply");
  if (doIt) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const { Pool } = require("pg"), local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" || local ? false : { rejectUnauthorized: false } });
  const client = await pool.connect();
  let found;
  try { await client.query("BEGIN READ ONLY"); found = await scan(client, arg("org")); }   // the counting writes nothing, and its transaction can't
  finally { await client.query("ROLLBACK").catch(() => {}); client.release(); await pool.end(); }
  const sum = new Map();
  for (const p of found.found) for (const [t, n] of Object.entries(p.tables)) { const k = `${p.org_id} ${t}`; sum.set(k, (sum.get(k) || 0) + n); }
  for (const [k, n] of [...sum].sort()) console.log(`${k} ${n}`);
  for (const r of found.cameBack) console.log(`${r.org_id} came back ${r.n}`);
  const back = found.cameBack.reduce((t, r) => t + r.n, 0), line = `${found.looked} erased, ${found.found.length} with something left; ${back} came back and ${back === 1 ? "is" : "are"} left alone`;
  if (!doIt) { console.log(`dry run: ${line}. Nothing was changed.`); return; }
  let n = 0;
  for (const p of found.found) if (await eraseAgain(p.org_id, p.id)) n++;
  console.log(`applied: ${line}. Erased again: ${n}.`);
}

if (require.main === module) main().then(() => process.exit(0), e => { console.error(e.message); process.exit(1); });
module.exports = { scan, left, eraseAgain };
