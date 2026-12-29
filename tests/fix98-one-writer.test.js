// tests/fix98-one-writer.test.js · FIX-98. ONE PIECE OF CODE ADDS THE PEOPLE MONEY AND IMPORTS BRING.
//
// server/core/newPerson.js writes a person, and nothing else adds one at the doors that use it. Moving a door there must
// change nothing, so §1 drives each door for real and compares EVERY column of each person it saves with what the door
// saved before it moved (tests/fixtures/fix98-one-writer.json). Each door gets somebody new, somebody already on file, and,
// where it saves an email, somebody whose deleted record is marked do not contact.
//
// THE KEPT ANSWER is never edited to match. A door is recorded once, on the main its PR branched from, BEFORE it moves:
//   FIX98_RECORD=till,deposit_slip node tests/fix98-one-writer.test.js
// Ids and times are taken out. A column the database has gained since must hold what a bare new row holds.
//
// §2 is the writer by itself: what it refuses, and that one call is one statement. The build's own check, which refuses a new
// place that adds people (arch-check, person-inserts), is proven able to fail in tests/ids1-new-ids.test.js §5.
//
// What would make it fail: a column dropped, added or saved as null where it was left out (planted: `stage: null` on To
// confirm), a door that finds or makes a different person, marks_kept_at given a time that isn't the database's own.
"use strict";
const fs = require("fs"), path = require("path");
const bcrypt = require("bcryptjs");
const { ok, summary, q, api, login, closeDb, drainQueue } = require("./helpers");

const ORG = "org_fix98", U = "u_fix98", ADMIN = "fix98admin@example.org", WHO = "Test Admin";
const KEPT = path.join(__dirname, "fixtures", "fix98-one-writer.json");
const RECORD = (process.env.FIX98_RECORD || "").split(",").map(s => s.trim()).filter(Boolean);
const mail = n => `${n}@fix98.test`;
const by = `'${U}','${WHO}'`;

async function clear() {
  const cols = await q("SELECT DISTINCT table_name AS t FROM information_schema.columns WHERE column_name='org_id' AND table_schema='public' AND table_name <> 'audit_log'");
  for (let pass = 0; pass < 5; pass++) {
    for (const { t } of cols) await q(`DELETE FROM "${t}" WHERE org_id = $1`, [ORG]).catch(() => {});
    if (await q("DELETE FROM orgs WHERE id = $1", [ORG]).then(() => true).catch(() => false)) break;
  }
}
const person = (id, name, email, more = {}) => {
  const c = Object.keys(more);
  return q(`INSERT INTO donors (id,org_id,name,email,created_by,created_by_name${c.map(x => "," + x).join("")}) VALUES ($1,$2,$3,$4,${by}${c.map((_, i) => ",$" + (i + 5)).join("")})`,
    [id, ORG, name, email, ...Object.values(more)]);
};

// ── the doors. Each case answers what the door said; who it made is read from the table.
let tok, RUN = 0;
async function quickbooks(lines) {
  const run = `qr98_${++RUN}`, picks = {};
  await q(`INSERT INTO qbo_read_runs (id,org_id,realm_id,status,created_by) VALUES ($1,$2,'98','review',$3)`, [run, ORG, U]);
  for (const [i, l] of lines.entries()) {
    const id = `${run}_${i}`;
    await q(`INSERT INTO qbo_read_lines (id,org_id,run_id,line_key,txn_type,txn_id,txn_date,cents,account_id,fund_id,customer_id,customer_name,business,method,bucket,candidates)
             VALUES ($1,$2,$3,$4,'SalesReceipt',$5,'2026-03-0' || $6::text,$7,'81','fund_fix98',$8,$9,$10,'Check','unmatched',$11::jsonb)`,
      [id, ORG, run, `98:${id}:1`, id, String(i + 1), 2500 + i, l.customer || `c${id}`, l.name, !!l.business, JSON.stringify({ facts: l.facts || {} })]);
    picks[id] = l.pick || "create";
  }
  const r = await api("POST", "/qbo/read/save", tok, { runId: run, picks });
  return { status: r.status, recorded: r.body.recorded, created: r.body.created };
}
async function toConfirm(newPerson) {
  const id = `cap98_${++RUN}`;
  await q(`INSERT INTO capture_items (id,org_id,kind,stakes,status,source,proposal,created_by) VALUES ($1,$2,'check','money','waiting','photo','{}'::jsonb,$3)`, [id, ORG, U]);
  const r = await api("POST", `/capture/${id}/confirm`, tok, { amountCents: 4000 + RUN, date: "2026-03-05", fundId: "fund_fix98", kind: "check", newPerson });
  await api("GET", `/capture/${id}/settled`, tok);
  return { status: r.status, error: r.body.error };
}
async function historyImport(people) {
  const headers = ["Donor ID", "Name", "Email", "Date", "Type", "Note"];
  const rows = people.map(([id, name, email], i) => ({ "Donor ID": id, Name: name, Email: email, Date: `2025-04-1${i}`, Type: "Note", Note: "Talked at the open house" }));
  const r = await api("POST", "/history-import/commit", tok, { importId: `imp_fix98_h${++RUN}`, fileName: "notes.csv", headers, rows, create: rows.map((_, i) => i) });
  return { status: r.status, interactions: r.body.interactions };
}
async function oldReport(body) {
  const r = await api("POST", "/old-reports/sh_fix98/add-person", tok, body);
  return { status: r.status, error: r.body.error };
}
async function grantImport(funders) {
  const headers = ["Funder", "EIN", "Program", "Amount Requested", "Status"];
  const r = await api("POST", "/grants/import", tok, { headers, rows: funders.map(([name, ein], i) => [name, ein, `Program ${++RUN} ${i}`, "2500", "Submitted"]) });
  return { status: r.status, created: r.body.counts && r.body.counts.created };
}

const DOORS = {
  quickbooks: {
    new: () => quickbooks([
      { name: "Quentin Books", facts: { name: "Quentin Books", email: mail("qb1"), line1: "9 Elm St", city: "Portland", state: "ME", postal: "04102" }, customer: "same" },
      { name: "Quentin Books", facts: { name: "Quentin Books", email: mail("qb1") }, customer: "same" },
      { name: "Harbor Hardware LLC", business: true }]),
    "already here, and picked": () => quickbooks([{ name: "Ada Here", pick: "d98_here" }]),
    "already here, and she chose Create": () => quickbooks([{ name: "Ada Here", facts: { name: "Ada Here", email: mail("here") } }]),
    marked: () => quickbooks([{ name: "Gone Quickbooks", facts: { name: "Gone Quickbooks", email: mail("gone-quickbooks") } }]),
  },
  to_confirm: {
    new: () => toConfirm({ name: "Connie Firm", email: "Connie@Fix98.test", line1: "1 Pier Rd", city: "Bath", state: "ME", postal: "04530" }),
    "new, a name only": () => toConfirm({ name: "Nora Nameonly" }),
    "already here": () => toConfirm({ name: "Ada Here", email: mail("here") }),
    marked: () => toConfirm({ name: "Gone To Confirm", email: mail("gone-to_confirm") }),
  },
  history_import: {
    new: () => historyImport([["H-1", "Hist, Olive", mail("hist1")], ["", "Paul Past", ""], ["", "", mail("hist3")]]),
    "already here": () => historyImport([["", "Ada Here", mail("here")]]),
    marked: () => historyImport([["", "Gone History", mail("gone-history_import")]]),
  },
  old_report: {
    new: () => oldReport({ name: "Rita Report", email: "Rita@Fix98.test" }),
    "new, an email only": () => oldReport({ email: mail("report2") }),
    "already here": () => oldReport({ name: "Ada Here", email: mail("here") }),
    marked: () => oldReport({ name: "Gone Report", email: mail("gone-old_report") }),
  },
  grant_import: {   // saves no email, so no mark can follow one
    new: () => grantImport([["Seabright Foundation", "12-3456789"], ["Harbor Trust", ""], ["Harbor Trust", ""]]),
    "already here": () => grantImport([["Pelican Fund", ""]]),
  },
};
const EMAILLESS = ["grant_import"];

// ── one row, as kept: every column, ids and times taken out
let TYPES;
const plain = row => Object.fromEntries(Object.keys(row).sort().map(k => {
  const v = row[k];
  if (v == null) return [k, null];
  if (k === "id") return [k, "<id>"];
  if (k === "created_import_id") return [k, "<import>"];
  return [k, /^timestamp/.test(TYPES[k]) ? "<time>" : v];
}));

(async () => {
  await clear();
  TYPES = Object.fromEntries((await q("SELECT column_name AS c, data_type AS t FROM information_schema.columns WHERE table_schema='public' AND table_name='donors'")).map(r => [r.c, r.t]));
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,emails_enabled,receipts_enabled,qbo_sync_enabled,timezone,timezone_confirmed_at)
           VALUES ($1,'One Writer Org','fix98',1,'active','growth',false,false,true,'America/New_York',NOW())`, [ORG]);
  await q(`INSERT INTO users (id,org_id,name,email,password_hash,role) VALUES ($1,$2,$3,$4,$5,'admin')`, [U, ORG, WHO, ADMIN, await bcrypt.hash("loadtest1234", 4)]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('fund_fix98',$1,'General Operating',false)`, [ORG]);
  await q(`INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,mapping,created_by,created_by_name) VALUES ('bkc_fix98',$1,'quickbooks','active','98','{"qbo":{"realmId":"98"}}'::jsonb,${by})`, [ORG]);
  await q(`INSERT INTO stored_sheets (id,org_id,kind,title,file_name,content_type,period_from,period_to,created_by,created_by_name) VALUES ('sh_fix98',$1,'old_report','Giving 2023','giving-2023.csv','text/csv','2023-01-01','2023-12-31',${by})`, [ORG]);
  tok = await login(ADMIN);
  await person("d98_here", "Ada Here", mail("here"));
  await person("d98_fund", "Pelican Fund", null, { kind: "organisation" });
  for (const door of Object.keys(DOORS).filter(d => !EMAILLESS.includes(d))) {
    await person(`d98_gone_${door}`, `Gone ${door}`, mail(`gone-${door}`), { do_not_contact: true });
    await api("DELETE", `/donors/d98_gone_${door}`, tok, {});
  }
  await person("d98_bare", "Bare Row", null);
  const bare = plain((await q("SELECT * FROM donors WHERE id='d98_bare'"))[0]);

  console.log("\n§1 the same people come out of every door");
  const kept = fs.existsSync(KEPT) ? JSON.parse(fs.readFileSync(KEPT, "utf8")) : {};
  for (const [door, cases] of Object.entries(DOORS)) {
    const got = {};
    for (const [name, go] of Object.entries(cases)) {
      const before = (await q("SELECT id FROM donors WHERE org_id=$1", [ORG])).map(r => r.id);
      const said = await go();
      await drainQueue();
      const made = await q("SELECT * FROM donors WHERE org_id=$1 AND NOT (id = ANY($2)) ORDER BY LOWER(name), LOWER(email), id", [ORG, before]);
      const lines = await q("SELECT note FROM interactions WHERE org_id=$1 AND created_by='system:kept-marks' AND donor_id = ANY($2)", [ORG, made.map(d => d.id)]);
      got[name] = JSON.parse(JSON.stringify({ said, lines: lines.map(l => l.note), made: made.map(plain) }));
    }
    if (RECORD.includes(door)) { kept[door] = got; console.log(`  kept    ${door}`); continue; }
    ok(`${door}: there is a kept answer for it`, !!kept[door]);
    for (const [name, g] of Object.entries(got)) {
      const want = (kept[door] || {})[name] || { made: [] }, diff = [];
      if (JSON.stringify(g.said) !== JSON.stringify(want.said)) diff.push({ said: g.said, was: want.said });
      if (JSON.stringify(g.lines) !== JSON.stringify(want.lines)) diff.push({ lines: g.lines, was: want.lines });
      if (g.made.length !== want.made.length) diff.push({ people: g.made.length, was: want.made.length });
      else g.made.forEach((row, i) => { for (const c of new Set([...Object.keys(row), ...Object.keys(want.made[i])])) {
        const was = c in want.made[i] ? want.made[i][c] : bare[c];
        if (JSON.stringify(row[c]) !== JSON.stringify(was)) diff.push({ who: row.name, column: c, now: row[c], was });
      } });
      ok(`${door}, ${name}: the same ${want.made.length === 1 ? "person" : want.made.length ? `${want.made.length} people` : "answer, and nobody added"}, every column`, !!want.said && !diff.length, diff);
    }
    ok(`${door}: somebody new is added, and says who added them`, got.new.made.length > 0 && got.new.made.every(d => d.created_by === U && d.created_by_name === WHO), got.new.made.map(d => d.created_by));
    ok(`${door}: somebody already here is not added again unless she chose to`, got["already here"] ? !got["already here"].made.length : !got["already here, and picked"].made.length);
    if (!EMAILLESS.includes(door)) ok(`${door}: back from the Trash, still marked do not contact, with one line that says so`, got.marked.made.length === 1 && got.marked.made[0].do_not_contact === true && got.marked.lines.length === 1, got.marked);
  }
  if (RECORD.length) {
    // One person to a line, so a changed column shows in a diff.
    const text = JSON.stringify(kept, (k, v) => (k === "made" ? v.map(r => "@@" + JSON.stringify(r)) : v), 1).replace(/"@@((?:[^"\\]|\\.)*)"/g, (_, s) => JSON.parse(`"${s}"`));
    fs.writeFileSync(KEPT, text + "\n");
  }

  await writer();
  await clear(); await closeDb(); summary();
})().catch(e => { console.error(e); process.exit(1); });

// ── §2 · the writer by itself
async function writer() {
  console.log("\n§2 the one writer");
  const { newPeople, DOORS: NAMES, COLUMNS, MAX_VALUES } = require("../server/core/newPerson");
  const { run } = require("../db"), who = { id: U, name: WHO };
  const sent = [], fake = async (s, p) => { sent.push([String(s), p]); return { changes: 0 }; };
  const refused = async (args, re, r = fake) => { const n = sent.length; try { await newPeople(r, { orgId: ORG, who, door: "to_confirm", people: [{ id: "d98_x", name: "X" }], ...args }); return "it was saved"; }
    catch (e) { return re.test(e.message) && sent.length === n ? true : e.message; } };
  const no = async (what, args, re) => { const r = await refused(args, re); ok(`refused before the database hears of it: ${what}`, r === true, r); };
  await no("a door nobody listed", { door: "side_door" }, /side_door/);
  await no("a column nobody listed, by its name", { people: [{ id: "d98_x", name: "X", favourite_color: "brass" }] }, /favourite_color/);
  await no("a column named like SQL", { people: [{ id: "d98_x", "name) SELECT 1 --": "X" }] }, /name\) SELECT/);
  await no("a person with nobody who added them", { who: null }, /who added/);
  await no("…or an empty one", { who: { id: "", name: "Nobody" } }, /who added/);
  await no("an actor slipped in as a column", { people: [{ id: "d98_x", name: "X", created_by: "u_other" }] }, /created_by/);
  await no("no organization", { orgId: null }, /organization/);
  await no("a person with no id", { people: [{ name: "X" }] }, /id/);
  await no("two people with different columns", { people: [{ id: "a", name: "A" }, { id: "b", name: "B", email: null }] }, /same columns/);
  await no("a kept-marks time that isn't the database's own", { people: [{ id: "d98_x", name: "X", marks_kept_at: "2026-12-28T00:00:00Z" }] }, /marks_kept_at/);
  await no("a list in a column that holds text", { people: [{ id: "d98_x", name: "X", tags: ["a"] }] }, /tags/);
  const wide = n => Array.from({ length: n }, (_, i) => ({ id: `d98_w${i}`, name: `Wide ${i}` })), fits = Math.floor(MAX_VALUES / 5);
  await no("more values than one statement can carry", { people: wide(fits + 1) }, /65,535/);
  ok("every door and column it lists is one word", Object.keys(NAMES).length === 18 && [...Object.keys(NAMES), ...COLUMNS].every(c => /^[a-z][a-z0-9_]*$/.test(c)), Object.keys(NAMES));
  const real = await q("SELECT column_name AS c FROM information_schema.columns WHERE table_schema='public' AND table_name='donors'");
  ok("every column it lists is on the table", COLUMNS.every(c => real.some(r => r.c === c)), COLUMNS.filter(c => !real.some(r => r.c === c)));

  sent.length = 0;
  ok("nobody to add is no statement", (await newPeople(fake, { orgId: ORG, who, door: "to_confirm", people: [] })).length === 0 && !sent.length);
  const n = { statements: 0 }, counted = (s, p) => { n.statements++; return run(s, p); };
  const ids = await newPeople(counted, { orgId: ORG, who, door: "combined_import", people: wide(fits) });
  const [{ c }] = await q("SELECT COUNT(*)::int AS c FROM donors WHERE org_id=$1 AND id LIKE 'd98\\_w%' AND created_by=$2", [ORG, U]);
  ok("as many people as one statement can carry are one statement, and their ids come back in order", n.statements === 1 && c === fits && ids.length === fits && ids[1] === "d98_w1", [n, c, ids.length]);

  await newPeople(run, { orgId: ORG, who, door: "to_confirm", people: [{ id: "d98_left", name: "Left Out" }] });
  await newPeople(run, { orgId: ORG, who, door: "to_confirm", people: [{ id: "d98_null", name: "Said Nothing", stage: null, status: null, country: null, tags: "[]", external_donor_ids: ["A1", "B2"], custom_fields: { shirt: "M" }, person_types: '["volunteer"]' }] });
  const [l, s] = await q("SELECT * FROM donors WHERE id IN ('d98_left','d98_null') ORDER BY id");
  ok("a column left out gets the table's default", l.stage === "cultivate" && l.status === "new" && l.country === "US" && JSON.stringify(l.person_types) === '["donor"]', l);
  ok("a column given as null is saved as null", s.stage === null && s.status === null && s.country === null, [s.stage, s.status, s.country]);
  ok("roles and old ids are saved as lists, given as one or already written out", JSON.stringify([s.external_donor_ids, s.person_types, s.custom_fields]) === '[["A1","B2"],["volunteer"],{"shirt":"M"}]', [s.external_donor_ids, s.person_types, s.custom_fields]);
  await newPeople(run, { orgId: ORG, who, door: "stripe", people: [{ id: "d98_kept", name: "Kept Marks", do_not_mail: true, marks_kept: "do not mail", marks_kept_at: "now" }] });
  const line = await q("SELECT note FROM interactions WHERE donor_id='d98_kept' AND created_by='system:kept-marks'");
  ok("marks a door kept are said once on the timeline, because the time is the database's own", line.length === 1 && /do not mail/.test(line[0].note), line);

  // The caller's own transaction: undone with it, never saved beside it.
  const { withTransaction, runTx } = require("../db");
  await withTransaction(async t => { await newPeople((x, p) => runTx(t, x, p), { orgId: ORG, who, door: "history_import", people: [{ id: "d98_undone", name: "Undone" }] }); throw new Error("changed her mind"); }).catch(() => {});
  ok("somebody added inside a transaction that fails is not left behind", !(await q("SELECT 1 FROM donors WHERE id='d98_undone'")).length);
}
