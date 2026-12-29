#!/usr/bin/env node
// FIX-152 · PEOPLE AN IMPORT JOINED BECAUSE THEY SHARED AN EMAIL. READ ONLY, there is no --apply.
//
// Before FIX-152 an import looked at the email and not the name, so the second of two people at one address vanished and
// their gifts and marks went on the first. Nothing already stored is changed by the build. This finds what it can:
//
//   DATABASE_URL=… node scripts/ops/fix152-joined-readonly.js
//       every organization, from what past imports kept about themselves. A FLOOR, NOT A COUNT: an import of a list of people
//       kept how many rows it read into somebody else by email, every import kept a few sampled rows, and imports of gifts
//       kept almost nothing more.
//   DATABASE_URL=… node scripts/ops/fix152-joined-readonly.js --org ID --file F [--file F2 …]
//       exact, from the original file or files, read by the import screen's own code: every gift row and the record its gift is
//       on, every row whose person has no record of their own at that email, and the records whose rows carry different titles
//       ("Mrs." on one, "Mr." on another), saying which of those are marked deceased.
//
// It prints record ids, row numbers and totals, NEVER A NAME OR AN EMAIL. A person does the repair, on the donor's page. No script
// moves money.
// Staging (the main checkout, linked to Railway):
//   railway run --environment staging --service web -- sh -c 'DATABASE_URL="$DATABASE_PUBLIC_URL" node scripts/ops/fix152-joined-readonly.js'
"use strict";
const fs = require("fs"), path = require("path");
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const AW = require("../../server/imports/asWritten");
const args = process.argv.slice(2), all = k => args.flatMap((a, i) => (a === k && args[i + 1] ? [args[i + 1]] : [])), [ORG] = all("--org"), FILES = all("--file");
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
if (!!ORG !== !!FILES.length) { console.error("--org and --file go together."); process.exit(1); }

const COLS = "id, name, LOWER(email) AS email, salutation, middle_name, suffix, file_name_as_written, deceased";
const TITLE = /^\s*(?:mr|mrs|ms|miss|mx|dr|prof|rev|revd|fr|hon)\b\.?\s*/i, bareName = x => String((x && typeof x === "object" ? x.name : x) || "").replace(TITLE, "");
const money = c => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const n = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
// before the build has reached a database, the column for the name as written isn't there
async function people(q, where, a) {
  try { return await q(`SELECT ${COLS} FROM donors WHERE deleted_at IS NULL AND ${where}`, a); } catch (e) {
    if (e.code !== "42703") throw e;
    return q(`SELECT ${COLS.replace("file_name_as_written", "NULL AS file_name_as_written")} FROM donors WHERE deleted_at IS NULL AND ${where}`, a);
  }
}

async function everyOrg(q, { atOneEmail }) {
  const imports = await q("SELECT id, org_id, summary_json::jsonb AS s FROM imports WHERE reversed_at IS NULL AND shape = 'sheet' ORDER BY org_id, started_at");
  const orgs = new Map();
  for (const i of imports) {
    const s = i.s || {}, o = orgs.get(i.org_id) || orgs.set(i.org_id, { rows: 0, imports: new Set(), records: new Set() }).get(i.org_id);
    for (const m of (s.sheetRows && s.sheetRows.mergedLines) || []) if (m.by === "email" && m.count > 0) { o.rows += m.count; o.imports.add(i.id); }
    const spot = ((s.verifyFile && s.verifyFile.spot) || []).filter(x => x.byId && x.name && x.key);
    if (!spot.length) continue;
    const named = new Map(spot.map(x => [x.key, x.name]));
    for (const d of await people(q, "org_id = $1 AND id = ANY($2::text[])", [i.org_id, [...named.keys()]]))
      if (atOneEmail(AW.nameOf(d), named.get(d.id)) === "different") { o.records.add(d.id); o.imports.add(i.id); }
  }
  let any = false;
  for (const [id, o] of orgs) if (o.imports.size) {
    any = true;
    console.log(`  ${id}: ${n(o.rows, "row", "rows")} read into somebody already on the list by email, ${n(o.records.size, "sampled record", "sampled records")} under a different name${o.records.size ? ` (${[...o.records].join(", ")})` : ""}. Imports: ${[...o.imports].join(", ")}`);
  }
  if (!any) console.log("  none");
  console.log(`\n${n(imports.length, "import", "imports")} read. This is a floor, not a count: a row read into somebody by email is often the same person twice, and imports of gifts kept almost nothing.`);
  console.log("For the exact list, ask that organization for its file and run this with --org and --file.");
}

async function sheetsOf(file, { gridsFromWorkbook, sheetFromText, decodeSpreadsheetBytesDetailed }) {   // as readSheetFile in SpreadsheetImport.jsx
  const buf = new Uint8Array(fs.readFileSync(file));
  if (/\.(xlsx|xlsm|xls|ods)$/i.test(file)) {
    const XLSX = require(path.join(__dirname, "../../client/node_modules/xlsx"));
    return gridsFromWorkbook(XLSX.read(buf, { type: "array", cellDates: true }), XLSX);
  }
  return [sheetFromText("Sheet1", decodeSpreadsheetBytesDetailed(buf).text)];
}

async function oneFile(q, org, file, no, L, titles) {
  const sheets = await sheetsOf(file, L), at = (sheet, line) => `file ${no}, ${sheets.length > 1 ? `sheet ${sheets.findIndex(x => x.name === sheet) + 1}, ` : ""}row ${line}`;
  const [saved] = await q("SELECT mapping FROM import_shape_mappings WHERE org_id = $1 AND kind = 'sheet' AND shape_key = $2", [org, L.headerSetKey(sheets)]);
  const mapping = saved ? (typeof saved.mapping === "string" ? JSON.parse(saved.mapping) : saved.mapping) || {} : {};
  const own = await require("../../server/imports/ownFields").forReading((s, a) => { let k = 0; return q(s.replace(/\?/g, () => `$${++k}`), a); }, org);
  const u = L.understand({ sheets, fileName: path.basename(file), today: new Date().toISOString().slice(0, 10), overrides: L.overridesFromMapping(sheets, mapping), answers: {}, ...own });
  const gifts = u.gifts.filter(g => g.kind === "gift"), who = new Map(u.people.map(p => [p.key, (p.writtenNames && p.writtenNames[0]) || p.written || { name: p.name }]));
  const held = new Map((await q(`SELECT g.idempotency_key AS k, g.id, g.donor_id FROM gifts g WHERE g.org_id = $1 AND g.idempotency_key = ANY($2::text[])`, [org, gifts.map(g => "sheet:" + g.rowId)])).map(r => [r.k, r]));
  const emails = [...new Set(u.people.map(p => p.email).filter(Boolean))];
  const here = await people(q, "org_id = $1 AND (id = ANY($2::text[]) OR LOWER(email) = ANY($3::text[]))", [org, [...held.values()].map(h => h.donor_id), emails]);
  const byId = new Map(here.map(d => [d.id, d])), byEmail = new Map(); for (const d of here) if (d.email) byEmail.set(d.email, [...(byEmail.get(d.email) || []), d]);
  // a record made before FIX-152 dropped any title its row had, so "Mrs. John" on John's record says nothing on its own. The
  // records whose rows carry two titles are listed at the end
  const fits = (d, name) => { const h = AW.nameOf(d), is = L.atOneEmail(h, name); return is === "ask" && !L.titleOf(h.name) && !L.titleOf(h.title) ? L.atOneEmail(h, { ...(typeof name === "string" ? { name } : name), name: bareName(name), title: null }) : is; };
  const plain = x => L.fold(bareName(x)).toLowerCase().replace(/\s+/g, " ").trim();
  let found = 0, wrong = 0, cents = 0, close = 0;
  console.log(`File ${no}:`);
  for (const g of gifts) {
    const w = who.get(g.personKey), h = held.get("sheet:" + g.rowId), d = h && byId.get(h.donor_id); if (!d) continue;
    found++;
    const is = fits(d, w && L.namesNobody(g.who) ? w : w && plain(w) === plain(g.who) ? w : g.who);
    if (is === "same") continue;
    if (is === "different") { wrong++; cents += g.cents; } else close++;
    console.log(`  ${at(g.sheet, g.line)}: gift ${h.id}, ${money(g.cents)}, is on record ${d.id}, whose name is ${is === "different" ? "a different person's" : "close. Look at it"}`);
  }
  let missing = 0;
  for (const p of u.people) {
    if (!p.email || p.kind === "organization") continue;
    const there = byEmail.get(p.email) || [], name = who.get(p.key);
    if (!there.length || L.namesNobody((name || {}).name) || there.some(d => L.atOneEmail(AW.nameOf(d), name) !== "different")) continue;
    missing++;
    const [sheet, line] = [p.lines[0].slice(0, p.lines[0].lastIndexOf(":")), p.lines[0].slice(p.lines[0].lastIndexOf(":") + 1)];
    console.log(`  ${at(sheet, line)}: nobody at that email has this row's name. Look for its phone, address and marks on ${n(there.length, "record", "records")} ${there.map(d => d.id).join(", ")}`);
  }
  for (const p of u.people) for (const w of p.email ? [p.written, ...(p.writtenNames || [])] : []) {
    const title = w && (L.titleOf(w.title) || L.titleOf(w.name)); if (!title) continue;
    const key = `${p.email}|${plain(w)}`;
    if (!titles.has(key)) titles.set(key, { said: new Map(), records: (byEmail.get(p.email) || []).filter(d => plain(d.name) === plain(w)) });
    titles.get(key).said.set(title.toLowerCase().replace(/\W/g, ""), at(w.sheet, w.line));
  }
  console.log(`  ${n(gifts.length, "gift", "gifts")} in the file, ${n(found, "gift", "gifts")} found in Steward. ${n(wrong, "gift", "gifts")} on a different person's record (${money(cents)}), ${n(close, "gift", "gifts")} on a close name, ${n(missing, "person", "people")} with no record of their own.`);
  if (gifts.length && !found) console.log("  None of these gifts were found. The file may have been changed since, never imported, undone, or imported on the workbook screen, whose gifts this can't trace.");
}

async function main() {
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect(), q = async (s, a) => (await c.query(s, a)).rows;
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const L = Object.assign({}, await import("../../shared/sheetRead.js"), await import("../../shared/importShape.js"), await import("../../shared/sheetRead/oneEmail.js"), await import("../../shared/sheetRead/deaths.js"));
    if (!ORG) await everyOrg(q, L);
    else {
      const titles = new Map();
      for (const [i, f] of FILES.entries()) await oneFile(q, ORG, f, i + 1, L, titles);
      const mixed = [...titles.values()].filter(t => t.said.size > 1 && t.records.length === 1);
      console.log(`\nOne record whose rows carry different titles ("Mrs." and "Mr."): ${mixed.length ? "" : "none"}`);
      for (const t of mixed) console.log(`  record ${t.records.map(d => d.id).join(", ")}: ${[...t.said.values()].join("; ")}. Two people may be on it${t.records[0].deceased ? ". IT IS MARKED DECEASED: check who died" : ""}`);
    }
    console.log("\nNothing was changed. A person moves a gift, on the donor's page.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.code || e.name, String(e.message).slice(0, 200)); process.exit(1); });
