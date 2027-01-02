// tests/lib/fix241ListChecks.js · FIX-241. ONE LIST DECIDES WHAT IS ERASED AND WHAT IS EXPORTED FOR A PERSON.
// Run by tests/trust2-erase.test.js, in an organization this file makes and empties. Made-up people only.
//
//   list     the list in server/erasure/personTables.js is whole: every column that points at a person, every table that may name one. With
//            survey_responses taken off it, and with a new table nobody put on it, the check names the table
//   every    one made-up person in every table on the list, a planted word in every column of words: the copy of their data holds a word
//            from each part it says it has, and nothing of anybody else's, no way in and no card; the erasure leaves none of it
//   trash    what was deleted of theirs can't be put back, and Trash and Recent changes don't name them
//   home     a household is named after who stays; a memo about two people keeps the other one
//   files    a line leaves an uploaded file, and the name leaves a stored report
//   two      two erased bidders in one auction
//   again    scripts/ops/fix241-erase-again.js: a dry run changes nothing, a run takes out what was left, twice finds nothing, and somebody
//            who came back is left alone
//
// PLANTED before it was trusted, each red: see docs/history/FIX-241.md.
"use strict";
const path = require("path");
const { execFileSync } = require("child_process");
const bcrypt = require("bcryptjs");
const { Client } = require("pg");
const H = require("../helpers");
const T = require("../../server/erasure/personTables");
const C = require("../../server/erasure/personCopy");
const ORG = "org_fx241list", THEM = "d_fx241_x", KIN = "d_fx241_kin", USER = "u_fx241list";
const NAME = "Ottoline Quarrenden-Voss", EMAIL = "ottoline.qv@fx241list.invalid", PHONE = "555-0188-241";
const KIN_NAME = "Barnaby Thistlewaite", KIN_EMAIL = "barnaby@fx241list.invalid", KIN_NOTE = "kin-private-words";
const WAY_IN = /token|secret|hash|sealed|pm_id|payment_method_id|customer_id$|subscription_id$/;
const pgUrl = process.env.DATABASE_URL;

async function wipe(c) {
  const ts = (await c.query(`SELECT c.table_name AS t FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name) WHERE c.table_schema = 'public' AND c.column_name = 'org_id' AND x.table_type = 'BASE TABLE'`)).rows.map(r => r.t);
  await c.query("SET session_replication_role = replica");
  for (const t of ts) await c.query(`DELETE FROM "${t}" WHERE org_id = $1`, [ORG]);
  for (const t of ["org_summary", "org_changes_floor"]) await c.query(`DELETE FROM ${t} WHERE org_key = $1`, [ORG]);
  await c.query("DELETE FROM orgs WHERE id = $1", [ORG]);
  await c.query("SET session_replication_role = DEFAULT");
}

// One row about them in every table on the list. Every foreign key points at a row planted here or is empty; every column a rule limits gets
// a value the rule allows; every other column of words holds "fxw~table.column~" and their name.
async function plantAll(c) {
  const all = new Set([...Object.keys(T.PEOPLE), ...Object.keys(T.WORDS), ...Object.keys(T.ADDRESS), ...Object.keys(T.ELSEWHERE)]);
  const own = new Set(["donors", "stored_sheets", "setup_files", "onboard_concierge_jobs", "erasure_records", "donor_merges", "voice_memos", "deleted_records", "email_suppressions", "kept_address_marks"]);   // planted below, or by another part
  const cols = (await c.query(`SELECT table_name t, column_name c, data_type ty, udt_name u, is_nullable n, is_generated g, is_identity i, column_default d FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, ordinal_position`)).rows;
  const by = {}; for (const r of cols) (by[r.t] ||= []).push(r);
  const rules = (await c.query(`SELECT conrelid::regclass::text t, contype k, pg_get_constraintdef(oid) def, confrelid::regclass::text parent, (SELECT array_agg(a.attname::text) FROM pg_attribute a WHERE a.attrelid = conrelid AND a.attnum = ANY(conkey)) cols
     FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype IN ('c', 'f')`)).rows;
  const allowed = {}, parent = {};
  for (const r of rules) {
    if (r.k === "f") { for (const col of r.cols) if (col !== "org_id") (parent[r.t] ||= {})[col] = r.parent; continue; }
    const m = r.def.match(/ARRAY\[([^\]]*)\]/); if (!m || r.cols.length !== 1) continue;
    const vs = [...m[1].matchAll(/'([^']*)'/g)].map(x => x[1]);
    if (vs.length) (allowed[r.t] ||= {})[r.cols[0]] = vs.find(v => /^(done|sent|closed|completed|finished|canceled|cancelled|ended|archived|dismissed|resolved|failed)$/.test(v)) || vs[0];
  }
  // A table one of these points at and that isn't on the list gets a row too, with plain words.
  const listed = new Set(all);
  for (const t of all) for (const [col, p] of Object.entries(parent[t] || {})) if (!["donors", "orgs", "users"].includes(p) && by[p].some(x => x.c === "org_id") && by[t].some(x => x.c === col)) all.add(p);
  const points = { donors: THEM, orgs: ORG, users: USER }, bad = {}, planted = {};
  for (const t of all) {
    if (own.has(t)) continue;
    const spec = T.PEOPLE[t] ? T.listOf(T.PEOPLE[t][1]) : [], jsonIds = T.PEOPLE[t] && T.PEOPLE[t][1].endsWith("{}"), address = T.ADDRESS[t] || [], names = [], vals = [], words = [];
    for (const r of by[t] || []) {
      if (r.g === "ALWAYS" || r.i === "YES") continue;
      const ours = (T.OURS[t] || "").split(" ").includes(r.c) || !(T.PEOPLE[t] || T.ADDRESS[t] || (T.WORDS[t] || []).flat().includes(r.c)), word = listed.has(t) && !ours ? `fxw~${t}.${r.c}~ ${NAME}` : `plain ${t}`, fk = (parent[t] || {})[r.c], ok1 = (allowed[t] || {})[r.c]; let v;
      if (r.c === "org_id") v = ORG;
      else if (r.c === "id") { if (/int/.test(r.ty)) continue; v = r.ty === "uuid" ? "00000000-0000-4000-8000-0000000fx241".replace("fx", "0a") : `fx_${t}`; }
      else if (spec.includes(r.c)) v = r.c === "donor_id_b" ? KIN : r.ty === "ARRAY" ? [THEM] : jsonIds ? JSON.stringify([THEM]) : THEM;
      else if (`${t}.${r.c}` in T.SECOND) v = r.ty === "ARRAY" ? [] : KIN;
      else if (fk) v = points[fk] && fk !== "donors" ? points[fk] : fk === "donors" ? KIN : all.has(fk) && !own.has(fk) ? `fx_${fk}` : null;
      else if (ok1 !== undefined) v = ok1;
      else if (r.c === address[0] || (/(^|_)emails?$|^sent_to$/.test(r.c) && r.u === "text")) v = T.PEOPLE[t] || T.ADDRESS[t] || (T.WORDS[t] || []).flat().includes(r.c) ? EMAIL : "office@fx241list.invalid";
      else if (/(^|_)(phone|mobile)$/.test(r.c)) v = PHONE;
      else if (/_by_name$|^(assigned_to|owner|officer|actor|user)_name$/.test(r.c)) v = "Dana Staff";
      else if (r.ty === "boolean") v = false;
      else if (/timestamp/.test(r.ty)) v = r.n === "NO" ? "2026-06-01T12:00:00Z" : /(created|closed|completed|canceled|processed|done|finished)_at$/.test(r.c) ? "2026-06-01T12:00:00Z" : null;
      else if (r.ty === "date") v = "2026-06-01";
      else if (/int|numeric|double|real/.test(r.ty)) v = 1;
      else if (r.ty === "bytea") v = Buffer.from(word);
      else if (r.ty === "uuid") v = "00000000-0000-4000-8000-000000000241";
      else if (/^time/.test(r.ty)) v = "12:00";
      else if (/xid8|snapshot/.test(r.u)) { if (r.n === "YES" || r.d) continue; v = "1"; }
      else if (r.ty === "ARRAY") v = r.u === "_text" ? [] : null;
      else if (/json/.test(r.ty)) { v = JSON.stringify(/^'\[/.test(r.d || "") ? [{ words: word }] : { words: word }); if (!ours) words.push(r.c); }
      else if (/(_at|_on|date|day|month|year|due|starts|ends)$/.test(r.c)) v = "2026-06-01";
      else if (/_id$|_by$|_key$|^key$|_ref$|_xid$/.test(r.c)) v = WAY_IN.test(r.c) ? `wayin_${t}` : r.c === "asset_id" || /asset/.test(r.c) ? null : `fx_${t}_${r.c}`;
      else if (WAY_IN.test(r.c)) v = `wayin_${t}`;
      else if (/^(status|state|kind|type|provider|source|mode|currency)$/.test(r.c)) v = r.d ? undefined : "done";
      else if (/tags$/.test(r.c)) v = "[]";
      else { v = word; if (!ours) words.push(r.c); }
      if (v === undefined) continue;
      if (v === null && r.n === "NO") v = r.ty === "ARRAY" ? [] : `fx_${t}_${r.c}`;
      names.push(`"${r.c}"`); vals.push(v);
    }
    const more = (PLANT[t] || {});
    for (const [k, v] of Object.entries(more)) { const i = names.indexOf(`"${k}"`); if (i >= 0) vals[i] = v; else { names.push(`"${k}"`); vals.push(v); } }
    try { await c.query(`INSERT INTO "${t}" (${names.join(",")}) VALUES (${vals.map((_, i) => "$" + (i + 1)).join(",")})`, vals); if (listed.has(t)) planted[t] = words.filter(w => !(w in more)); } catch (e) { bad[t] = e.message; }
  }
  return { planted, bad };
}
// What a table's own rule asks for that can't be read from its limits.
const PLANT = { receipts: { snapshot: JSON.stringify({ donorName: NAME, donorAddress: "fxw~receipts.snapshot~", customMessage: `Dear ${NAME}` }) }, threads: { closed_at: null, close_kind: null }, portfolio_members: { household_id: null },
  auctions: { opens_at: "2026-06-01T12:00:00Z", closes_at: "2026-06-02T12:00:00Z" }, giving_sources: { credentials_sealed: null }, bookkeeping_connections: { credentials_sealed: null } };

// On the list and in the copy, and what they hold in text isn't words: ids for an Undo, a file's type, amounts and kinds from a fixed list, what a rule did (each thing is in its own part).
const NO_WORDS = { workflow_runs: 1, deceased_marks: 1, video_thanks: 1, person_signals: 1 };

// Rows that stay, with words that are the organization's or Steward's: the name in them comes out, and the rest stays.
const STAYS = ["grants.notes", "grants.history", "grants.description", "grants.requirements", "grants.decline_reason", "grants.outcomes", "tasks.title",   // the grant's own, and its deadlines'
  "volunteer_groups.name", "auction_items.title", "auction_items.description",   // a group, a thing for sale
  "email_log.error", "pledges.reminder_error", "qbo_read_lines.reason", "import_file_rows.reason", "import_file_rows.words",   // what Steward wrote
  "gift_bookkeeping_syncs.error", "gift_bookkeeping_syncs.sent_lines", "gift_bookkeeping_syncs.change_try", "gift_bookkeeping_syncs.sent_body"];   // what went to QuickBooks, so nothing goes twice

async function checks({ ok, api, q, login }) {
  const c = new Client({ connectionString: pgUrl, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } }); await c.connect();
  try { await run({ ok, api, q, login, c }); }
  finally { await wipe(c).catch(e => console.error("fix241 list: tidy up:", e.message)); await c.end(); }
}

async function run({ ok, api, q, login, c }) {
  // ── list ────────────────────────────────────────────────────────────────
  const moved = require("../../routes/dataHealth").MERGE_REFS || [];
  const gaps = () => T.missing(q, moved);
  ok("FIX-241 list: the list is whole, and a merge's own list was read for it", (await gaps()).length === 0 && moved.length > 20, { gaps: await gaps(), moved: moved.length });
  const kept = [T.PEOPLE.survey_responses, T.WORDS.survey_responses]; delete T.PEOPLE.survey_responses; delete T.WORDS.survey_responses;
  const off = await gaps(); [T.PEOPLE.survey_responses, T.WORDS.survey_responses] = kept;
  ok("FIX-241 list: a table taken off it is named", off.length > 0 && off.every(x => x.startsWith("survey_responses")), off);
  await q("CREATE TABLE fx241_made_up (id text, org_id text, donor_id text)"); const fresh = await gaps(); await q("DROP TABLE fx241_made_up");
  ok("FIX-241 list: a new table nobody put on it is named", fresh.length === 1 && /^fx241_made_up\.donor_id /.test(fresh[0]), fresh);

  // ── every ───────────────────────────────────────────────────────────────
  await wipe(c);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'List Pantry','fx241-list',1,'active','team')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,'owner@fx241list.local',$3,'Owner','admin')`, [USER, ORG, bcrypt.hashSync("loadtest1234", 10)]);
  const person = (id, name, email, notes, phone) => q(`INSERT INTO donors (id,org_id,name,email,phone,stage,notes,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'active',$6,'system:test','test')`, [id, ORG, name, email, phone, notes]);
  await person(THEM, NAME, EMAIL, "fxw~donors.notes~", PHONE); await person(KIN, KIN_NAME, KIN_EMAIL, KIN_NOTE, "555-0177-241");
  await c.query("SET session_replication_role = replica");
  const { planted, bad } = await plantAll(c);
  // Their household, with somebody who stays; a record merged into theirs; a memo about them, and one about the two of them.
  await c.query("UPDATE donors SET household_id = 'fx_households' WHERE org_id = $1", [ORG]);
  await c.query(`INSERT INTO donors (id,org_id,name,email,notes,stage,deleted_at,created_by,created_by_name) VALUES ('d_fx241_m',$1,'Ottie Quarrenden','ottie.q@fx241list.invalid','fxw~merged.notes~','active',NOW(),'system:test','test')`, [ORG]);
  await c.query(`INSERT INTO donor_merges (id,org_id,kept_id,merged_id,kept_name,merged_name,kept_before,merged_before,set_aside,created_by) VALUES ('fx_donor_merges',$1,$2,'d_fx241_m',$3,'Ottie Quarrenden',$4,$5,$6,'system:test')`,
    [ORG, THEM, NAME, JSON.stringify({ name: NAME, notes: "fxw~donor_merges.kept_before~" }), JSON.stringify({ name: "Ottie Quarrenden" }), JSON.stringify([{ words: "fxw~donor_merges.set_aside~" }])]);
  await c.query(`INSERT INTO voice_memos (id,org_id,text,donor_ids,read,created_by) VALUES ('fx_memo1',$1,'fxw~voice_memos.text~ of Ottoline',$2,'{"words":"fxw~voice_memos.read~"}','system:test'),
     ('fx_memo2',$1,$3,$4,'{}','system:test')`, [ORG, JSON.stringify([THEM]), `Met Ottoline and Barnaby. Ottoline is well, Barnaby wants the roof report.`, JSON.stringify([THEM, KIN])]);
  // Two files somebody uploaded, and a report a board was shown.
  const grid = [["Name", "Email", "Gift"], [NAME, EMAIL, "50"], [KIN_NAME, KIN_EMAIL, "75"]], csv = grid.map(l => l.join(",")).join("\n");
  await c.query(`INSERT INTO setup_files (id,org_id,run_id,name,body,created_by) VALUES ('fx_setup',$1,'fx_run','donors.csv',$2,'system:test')`, [ORG, JSON.stringify({ bytes: Buffer.from(csv).toString("base64"), sheets: [{ name: "Sheet1", grid }], text: csv })]);
  await c.query(`INSERT INTO onboard_concierge_jobs (id,org_id,file_name,file_size,file_data,sheets,created_by,created_by_name) VALUES ('fx_job',$1,'donors.csv',$2,$3,$4,'system:test','test')`, [ORG, csv.length, Buffer.from(csv), JSON.stringify([{ name: "Sheet1", grid }])]);
  await c.query(`INSERT INTO portal_assets (id,org_id,kind,content_type,bytes,data) VALUES ('pa_0123456789abcdef01234567',$1,'ixfile','text/csv',$2,$3)`, [ORG, csv.length, Buffer.from(csv).toString("base64")]).catch(e => { bad.portal_assets = e.message; });
  await c.query(`INSERT INTO stored_sheets (id,org_id,kind,title,file_name,content_type,asset_id,headers,rows,created_by) VALUES ('fx_sheet',$1,'table','Top givers','donors.csv','text/csv','pa_0123456789abcdef01234567',$2,$3,'system:test')`, [ORG, JSON.stringify(grid[0]), JSON.stringify(grid.slice(1))]);
  const other = "Name,Email,Gift\n" + grid[2].join(",");
  await c.query(`INSERT INTO portal_assets (id,org_id,kind,content_type,bytes,data) VALUES ('pa_0123456789abcdef01234568',$1,'ixfile','text/csv',$2,$3)`, [ORG, other.length, Buffer.from(other).toString("base64")]);
  await c.query(`INSERT INTO stored_sheets (id,org_id,kind,title,file_name,content_type,asset_id,headers,rows,created_by) VALUES ('fx_sheet2',$1,'table','Somebody else','other.csv','text/csv','pa_0123456789abcdef01234568',$2,$3,'system:test')`, [ORG, JSON.stringify(grid[0]), JSON.stringify(grid.slice(2))]);
  // Somebody else in the same auction, who is erased too.
  await person("d_fx241_two", "Leopold Ashgrove-Pym", "leopold@fx241list.invalid", null, null);
  await c.query(`INSERT INTO auction_bidders (id,org_id,auction_id,donor_id,name,email,token_hash,bidder_number,created_by) VALUES ('fx_bidder2',$1,'fx_auctions','d_fx241_two','Leopold Ashgrove-Pym','leopold@fx241list.invalid','wayin_two',2,'system:test')`, [ORG]).catch(e => { bad.bidder = e.message; });
  await c.query("SET session_replication_role = DEFAULT");
  ok("FIX-241 every: a row about them is in every table on the list", Object.keys(bad).length === 0, bad);
  const at = (await login("owner@fx241list.local", "loadtest1234")), tok = at.token || at;
  // Every row that holds a word of this file's, by table and column. The audit log is read through its redacted copies (erase2-nowhere).
  const texts = (await q(`SELECT c.table_name t, c.column_name c FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name) WHERE c.table_schema = 'public' AND x.table_type = 'BASE TABLE' AND c.table_name <> 'fin_audit_log'
     AND c.data_type IN ('text', 'character varying', 'jsonb', 'json', 'bytea', 'ARRAY') AND EXISTS (SELECT 1 FROM information_schema.columns o WHERE o.table_schema = 'public' AND o.table_name = c.table_name AND o.column_name = 'org_id')`));
  const byTable = Map.groupBy(texts, r => r.t);
  const holding = async needles => {
    const hits = [];
    for (const [t, cs] of byTable) {
      const text = x => `COALESCE(CASE WHEN pg_typeof("${x}")::text = 'bytea' THEN encode("${x}"::text::bytea, 'escape') ELSE "${x}"::text END, '')`;
      const [r] = await q(`SELECT ${cs.map((x, i) => `bool_or(${text(x.c)} ILIKE ANY ($2::text[])) AS c${i}`).join(", ")} FROM "${t}" WHERE org_id = $1`, [ORG, needles.map(n => `%${n}%`)]);
      cs.forEach((x, i) => { if (r[`c${i}`]) hits.push(`${t}.${x.c}`); });
    }
    return hits;
  };
  const before = await holding(["fxw~"]);
  ok("FIX-241 every: the search sees what was planted", before.length > 250, before.length);

  const ex = await api("GET", `/donors/${THEM}/export-data`, tok), copy = JSON.stringify(ex.body);
  const said = new Set([...copy.matchAll(/fxw~(\w+)\./g)].map(m => m[1]));
  const part = Object.entries(T.PEOPLE).filter(([, p]) => !p[2].startsWith("no: "));
  const empty = part.filter(([t, p]) => { const g = ex.body[p[2]]; return !(g && (Array.isArray(g) ? g.length : Object.keys(g).length)); }).map(([t, p]) => `${t}: ${p[2]}`);
  ok("FIX-241 export: every part the list names is there and has something in it", ex.status === 200 && empty.length === 0, { status: ex.status, empty });
  const silent = part.filter(([t]) => (planted[t] || []).length && !said.has(t) && !NO_WORDS[t]).map(([t]) => `${t}: ${planted[t]}`);
  ok("FIX-241 export: and holds their words from each of them", silent.length === 0, silent);
  ok("FIX-241 export: no way in and no card is in it", !/wayin_/.test(copy), [...new Set(copy.match(/.{60}wayin_\w+/g))]);
  ok("FIX-241 export: nobody else's details are in it", ![KIN_EMAIL, KIN_NOTE, KIN_NAME, "555-0177-241"].some(x => copy.includes(x)), [KIN_EMAIL, KIN_NOTE, KIN_NAME, "555-0177-241"].filter(x => copy.includes(x)));

  const er = await api("POST", `/donors/${THEM}/erase`, tok, { confirm: "ERASE", planStays: true });
  ok("FIX-241 every: they are erased", er.status === 200, er);
  const name = await holding(["Quarrenden", "ottoline", PHONE]);
  ok("FIX-241 every: no table has their name, an address or a phone", name.length === 0, name);
  const words = (await holding(["fxw~"])).filter(x => (T.PEOPLE[x.split(".")[0]] || T.ADDRESS[x.split(".")[0]]) && !STAYS.some(k => x === k));
  ok("FIX-241 every: and none of the words on what was theirs is left, except where only the name comes out", words.length === 0, words);

  // ── home, files, two ────────────────────────────────────────────────────
  const [home] = await q("SELECT name FROM households WHERE id='fx_households'"), memos = await q("SELECT id, text FROM voice_memos WHERE org_id=$1", [ORG]);
  ok("FIX-241 home: the household is named after who stays", home.name === "The Thistlewaite household", home);
  ok("FIX-241 home: a memo only about them is gone, and one about two people keeps the other one's part", memos.length === 1 && /an erased person/.test(memos[0].text) && /Barnaby wants the roof report/.test(memos[0].text) && !/Ottoline/.test(memos[0].text), memos);
  const [f] = await q("SELECT body FROM setup_files WHERE id='fx_setup'"), [j] = await q("SELECT sheets, convert_from(file_data, 'UTF8') AS bytes FROM onboard_concierge_jobs WHERE id='fx_job'"), [sh] = await q("SELECT rows, asset_id FROM stored_sheets WHERE id='fx_sheet'");
  ok("FIX-241 files: their line is out of an uploaded file, and everybody else's is there", !/Ottoline/i.test(f.body + JSON.stringify(j)) && [f.body, JSON.stringify(j.sheets), j.bytes].every(x => x.includes(KIN_EMAIL)), { f, j });
  ok("FIX-241 files: a stored report keeps its line without the name, and not the file it came from", JSON.stringify(sh.rows) === JSON.stringify([["an erased person", "an erased person", "50"], [KIN_NAME, KIN_EMAIL, "75"]]) && sh.asset_id === null
    && (await q("SELECT 1 AS x FROM portal_assets WHERE id='pa_0123456789abcdef01234567' AND deleted_at IS NULL")).length === 0, sh);
  ok("FIX-241 files: a file that doesn't name them stays as it was", (await q("SELECT asset_id FROM stored_sheets WHERE id='fx_sheet2'"))[0].asset_id === "pa_0123456789abcdef01234568" && (await q("SELECT 1 AS x FROM portal_assets WHERE id='pa_0123456789abcdef01234568' AND deleted_at IS NULL")).length === 1, "");
  const two = await api("POST", "/donors/d_fx241_two/erase", tok, { confirm: "ERASE" }), bidders = await q("SELECT name, email FROM auction_bidders WHERE org_id=$1", [ORG]);
  ok("FIX-241 two: two erased bidders in one auction", two.status === 200 && bidders.length === 2 && bidders.every(b => b.name === "Erased person" && b.email === ""), { two, bidders });

  // ── trash ───────────────────────────────────────────────────────────────
  const today = require("../clock").dayOffset(0), p = (await api("POST", "/donors", tok, { name: "Perpetua Hollingdale", email: "perpetua@fx241list.invalid" })).body.id;
  const note = (await api("POST", `/donors/${p}/interactions`, tok, { type: "note", note: "Perpetua told me about her surgery", date: today })).body, gift = (await api("POST", `/donors/${p}/gifts`, tok, { amount: 40, date: today, notes: "from her surgery fund" })).body;
  await api("DELETE", `/interactions/${note.id}`, tok); // a gift taken off by a removal waits with its copy (routes/removal.js); this one is put there as that does
  await q("INSERT INTO deleted_records (id,org_id,table_name,record_id,row_data,created_by,created_by_name) SELECT 'fx_del_gift', org_id, 'gifts', id, to_jsonb(g), $2, 'Owner' FROM gifts g WHERE id = $1", [(gift.gift || gift).id, USER]);
  await api("DELETE", `/gifts/${(gift.gift || gift).id}`, tok);
  const inTrash = () => q("SELECT id, table_name, row_data FROM deleted_records WHERE org_id=$1 AND record_id = ANY($2)", [ORG, [note.id, (gift.gift || gift).id]]), had = await inTrash();
  await api("POST", `/donors/${p}/erase`, tok, { confirm: "ERASE" });
  const has = await inTrash(), of = t => (had.find(x => x.table_name === t) || {}).id, back = [];
  for (const t of ["interactions", "gifts"]) back.push(await api("POST", `/deleted-records/${of(t)}/restore`, tok));
  const seen = JSON.stringify([(await api("GET", "/recent-changes", tok)).body, (await api("GET", "/trash/people", tok)).body]);
  ok("FIX-241 trash: a deleted note goes with them, and a deleted gift keeps its amount and no words", had.length === 2 && has.length === 1 && has[0].table_name === "gifts" && !/surgery/.test(JSON.stringify(has)) && Number(has[0].row_data.amount) === 40, { had: had.length, has });
  ok("FIX-241 trash: neither can be put back, and the gift says why", back[0].status === 404 && back[1].status === 410 && back[1].body.sentence === "This person was erased, so it can't come back.", back);
  ok("FIX-241 trash: Recent changes and Trash have nothing of theirs", !/Perpetua|surgery/i.test(seen), (seen.match(/.{80}(Perpetua|surgery).{40}/i) || [])[0]);

  // ── again ───────────────────────────────────────────────────────────────
  const script = (...a) => execFileSync(process.execPath, [path.join(__dirname, "..", "..", "scripts/ops/fix241-erase-again.js"), `--org=${ORG}`, ...a], { encoding: "utf8", env: process.env });
  await c.query("SET session_replication_role = replica");
  await c.query(`INSERT INTO tasks (id,org_id,title,donor_id,created_by) VALUES ('fx_late',$1,'Ask about the surgery',$2,'system:test')`, [ORG, p]);
  await c.query(`INSERT INTO person_changes (id,org_id,donor_id,before,after,created_by,created_by_name) VALUES ('fx_latepc',$1,$2,'{"phone":"555-0166"}','{}','system:test','test')`, [ORG, p]);
  await person("d_fx241_dbl", "Perpetua H", "perpetua.old@fx241list.invalid", "fxw~late~", null); await c.query("UPDATE donors SET do_not_email = TRUE WHERE id = 'd_fx241_dbl'");
  await c.query(`INSERT INTO donor_merges (id,org_id,kept_id,merged_id,kept_name,merged_name,kept_before,merged_before,created_by) VALUES ('fx_late_merge',$1,$2,'d_fx241_dbl','Erased person','Perpetua H','{}','{"name":"Perpetua H"}','system:test')`, [ORG, p]);
  await person("d_fx241_back", "Rowena Castleby", "rowena@fx241list.invalid", "put back on purpose", null);
  await c.query(`INSERT INTO erasure_records SELECT (jsonb_populate_record(NULL::erasure_records, to_jsonb(e) || '{"id":"er_fx241_back","record_number":"ER-FX241-BACK","person_id":"d_fx241_back","seq":9003}')).* FROM erasure_records e WHERE org_id = $1 AND person_id = $2`, [ORG, p]);
  await c.query("SET session_replication_role = DEFAULT");
  const state = async () => JSON.stringify(await q(`SELECT (SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM donors d WHERE org_id=$1) AS d, (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM tasks t WHERE org_id=$1) AS t, (SELECT COUNT(*) FROM person_changes WHERE org_id=$1) AS c`, [ORG]));
  const proof = async () => JSON.stringify(await q("SELECT to_jsonb(e) AS e FROM erasure_records e WHERE org_id=$1 ORDER BY id", [ORG]));
  const was = [await state(), await proof()], dry = script();
  ok("FIX-241 again: a dry run counts, names nobody and changes nothing", /tasks 1\b/.test(dry) && /person_changes 1\b/.test(dry) && /1 came back/.test(dry) && /Nothing was changed/.test(dry) && !/Perpetua|Rowena/.test(dry) && await state() === was[0], dry);
  const did = script("--apply"), twice = script(), after = JSON.parse(await state())[0];
  ok("FIX-241 again: a run takes out what was left, with the record merged into theirs, and a second finds nothing", /Erased again: 1\./.test(did) && /, 0 with something left/.test(twice) && !(after.t || []).some(t => t.id === "fx_late") && (await holding(["Perpetua", "fxw~late", "555-0166"])).filter(x => !x.startsWith("email_suppressions")).length === 0,
    { did, twice, left: await holding(["Perpetua", "fxw~late", "555-0166"]) });
  ok("FIX-241 again: whoever came back, and the records of the erasures, are as they were; a do not email lasts", after.d.find(d => d.id === "d_fx241_back").notes === "put back on purpose" && await proof() === was[1]
    && (await q("SELECT 1 AS x FROM email_suppressions WHERE org_id=$1 AND email='perpetua.old@fx241list.invalid'", [ORG])).length === 1, after.d.length);
}
module.exports = { checks };
