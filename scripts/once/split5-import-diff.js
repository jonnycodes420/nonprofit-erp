#!/usr/bin/env node
// scripts/once/split5-import-diff.js · SPLIT-5. EVERY FILE READS AND LANDS ON THE BRANCH AS IT DID ON MAIN.
//
// Runs the same files through two trees (main and the branch), each against its own local server and its own
// fresh database, one fresh org per file, and compares three things per file:
//   reader   the pure layer: the text decoded, the analysis, the shape, each preset's mapping, the ledger rows,
//            the workbook submission, the setup reading, the one reader's understanding
//   preview  POST /sheet-import/understand's whole answer, and the preview's headline
//   receipt  the commit's answer, the stored receipt, GET /imports/:id, and the workbook door's two writes
//   rows     every row the import wrote, in every table with an org_id
// Generated ids and times are the only things masked; a gift's donor_id is compared as that donor's name and email.
//
// Files: every .csv, .tsv, .xls and .xlsx under tests/fixtures/ and tests/fleet/fixtures/, plus TYPES-1's generated
// files (tests/fixtures/import/types1/gen.cjs, seeds 1 to --seeds). Where a file asks a question, the same first
// answer is given on both sides.
//
//   node scripts/once/split5-import-diff.js --main <tree> --branch <tree> --main-base http://localhost:PORT
//     --branch-base http://localhost:PORT --main-db <url> --branch-db <url> [--seeds 60] [--only text] [--out file]
//
// Local only: tests/helpers.js refuses any BASE or DATABASE_URL that is not localhost. Sends nothing.
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), crypto = require("crypto");
const { spawn } = require("child_process");
const { pathToFileURL } = require("url");
const ROOT = path.join(__dirname, "..", "..");
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const TODAY = "2026-12-14", YEAR = 2026;
const sha = s => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);

// A stable text of anything a reader returns: keys in order, a RegExp, a Map, a Set and a Date as themselves.
const stable = v => JSON.stringify(v, function (k, x) {
  const raw = this[k];
  if (raw instanceof Date) return "date:" + raw.toISOString();
  if (x instanceof RegExp) return "re:" + x;
  if (x instanceof Map) return { __map: [...x] };
  if (x instanceof Set) return { __set: [...x] };
  if (typeof x === "function") return "fn";
  if (typeof x === "number" && !Number.isFinite(x)) return "num:" + x;
  if (x === undefined) return "undefined";
  return x;
}, 1);

function fixtures() {
  const out = [], walk = d => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const r = d + "/" + e.name; if (e.isDirectory()) walk(r); else if (/\.(csv|tsv|xlsx?)$/i.test(e.name)) out.push(r); } };
  walk("tests/fixtures"); walk("tests/fleet/fixtures");
  return out;
}

async function side() {
  const tree = arg("tree"), outDir = arg("out"), seeds = Number(arg("seeds", 60)), only = arg("only", "");
  const H = require(path.join(ROOT, "tests", "helpers.js")), bcrypt = require("bcryptjs");
  const XLSX = require(path.join(ROOT, "client", "node_modules", "xlsx"));
  const lib = f => import(pathToFileURL(path.join(tree, "shared", f)).href);
  const IS = await lib("importShape.js"), SR = await lib("sheetRead.js"), SP = await lib("sourcePresets.js"), MP = await lib("migrationPresets.js");
  const NP = await lib("npspPreset.js"), SF = await lib("setupFiles.js"), IH = await lib("importHeadline.js"), ES = await lib("exportShapes.js"), CF = await lib("customFieldShape.js");
  const attempt = f => { try { return f(); } catch (e) { return { threw: e.message }; } };

  const jobs = fixtures().map(f => ({ name: f, files: [f] }));
  // the pairs a person drops together
  const KEY = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/import/systems-full/expected.json"), "utf8"));
  for (const [k, v] of Object.entries(KEY)) if (v.files.length > 1) jobs.push({ name: `systems-full pair: ${k}`, files: v.files.map(f => "tests/fixtures/import/systems-full/" + f) });
  const G = require(path.join(ROOT, "tests/fixtures/import/types1/gen.cjs"));
  for (let s = 1; s <= seeds; s++) { const f = G.genFile(s); jobs.push({ name: `TYPES-1 ${f.name}`, bytes: f.bytes, files: [f.name] }); }

  function reader(name, bytes) {
    const R = {};
    if (/\.xlsx?$/i.test(name)) {
      const grids = SR.gridsFromWorkbook(XLSX.read(bytes, { type: "buffer", cellDates: true }), XLSX);
      const wb = XLSX.read(bytes, { type: "buffer", cellNF: true, cellFormula: true, cellStyles: true });
      const sheets = IS.extractWorkbookFromSheetJS(wb, XLSX).map(s => {
        if (!s.records.length) return { name: s.name, headers: [], rows: [], typedRows: [], rowCount: 0, meta: s.meta, formulaCellRatio: s.formulaCellRatio };
        const a = IS.analyzeWorkbookSheet(s.records);
        return { name: s.name, ...a, rowCount: a.records, meta: s.meta, formulaCellRatio: s.formulaCellRatio };
      });
      const roled = IS.classifyWorkbookSheets(sheets), legend = IS.extractWorkbookLegend(roled), signals = IS.buildWorkbookSignals(roled, legend);
      const sub = attempt(() => IS.buildWorkbookSubmission(roled, { signals, signalAnswers: {}, legend, currentYear: YEAR, anchorDate: TODAY }));
      Object.assign(R, { grids, roled, legend, signals, sub, promise: sub.threw ? null : attempt(() => IS.buildImportPromise(sub)), asWorkbook: SR.readsAsWorkbook(grids, roled) });
      const mapper = roled.filter(s => s.headers && s.headers.length).map(s => ({ headers: s.headers, rows: s.rows }));
      R.mapper = mapper.map(x => oldMapper(x));
      return { R, sheets: grids, sub: sub.threw ? null : sub };
    }
    const dec = IS.decodeSpreadsheetBytesDetailed(new Uint8Array(bytes));
    const a = IS.analyzeCsvText(dec.text), w = attempt(() => IS.analyzeWorkbookSheet(IS.parseCsvRecords(dec.text)));
    const sheet = SR.sheetFromText("Sheet1", dec.text);
    Object.assign(R, { dec, a, w, sheet, adaptive: attempt(() => SR.wantsAdaptiveReading({ headers: a.headers, rows: a.rows })),
      setup: attempt(() => SF.readSetupFiles([{ name, text: dec.text }], { anchorDate: TODAY, currentYear: YEAR })), mapper: oldMapper(a) });
    return { R, sheets: [sheet], sub: null };
  }
  // what the column mapper reads of one table: every detection and every row
  function oldMapper({ headers = [], rows = [] }) {
    return attempt(() => {
      const tx = IS.autoDetectTxMapping(headers, rows), mig = MP.detectMigrationPreset(headers), np = NP.detectNpsp(headers), src = SP.detectSourcePreset(headers);
      const flags = IS.detectFlagColumns(headers), owner = IS.detectOwnerColumn(headers);
      const out = { shape: IS.detectImportShape(headers, rows), tx, mig, np, src, flags, owner, amounts: IS.scanAmountShapedColumns(headers, rows),
        exportShape: ES.shapeOfTable(headers, rows.map(r => headers.map(h => r[h]))), std: attempt(() => IS.buildStandardMapping(headers, rows, "donor")), stdGift: attempt(() => IS.buildStandardMapping(headers, rows, "gift")),
        owners: owner ? attempt(() => IS.matchOwnersToUsers(rows.map(r => r[owner]), [{ id: "u1", name: "Allie Test", email: "allie@example.test" }, { id: "u2", name: "Jane Smith", email: "jane@example.test" }])) : null };
      const maps = { auto: tx };
      for (const k of MP.MIGRATION_PRESET_KEYS) { const m = MP.migrationMapping(headers, k); out["mig:" + k] = m; if (m && mig && mig.key === k) maps[k] = m.txMap; }
      if (np && np.isNpsp) { const m = NP.npspMapping(headers, {}); out.npsp = m; if (m.txMap) maps.npsp = m.txMap; out.npspRows = rows.map(r => NP.npspGiftDecision(r)); }
      for (const k of SP.PRESET_KEYS) { const p = attempt(() => SP.applySourcePreset(k, headers)); out["src:" + k] = p; out["srcRows:" + k] = rows.slice(0, 500).map(r => attempt(() => SP.classifyStatementRow(k, r, p))); }
      for (const [k, m] of Object.entries(maps)) {
        const built = attempt(() => IS.buildTransactionRows({ headers, rows }, m, { currentYear: YEAR, today: TODAY, flagColumns: flags, coerceCustomValue: CF.coerceCustomValue }));
        out["rows:" + k] = built; out["props:" + k] = attempt(() => IS.buildProposalRows({ headers, rows }, m, { today: TODAY }));
        out["both:" + k] = attempt(() => IS.buildGiftItemsFromLedger(rows, m, IS.findDonorIdHdr(headers)));
        out["sust:" + k] = attempt(() => IS.detectImportedSustainers(built.donors || [], built.gifts || []));
      }
      return out;
    });
  }

  async function freshOrg(id) {
    await H.q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,$2,$3,1,'active','impact')`, [id, `Diff ${id} (test)`, id.replace(/_/g, "-")]);
    await H.q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Allie Test','admin')`, ["u_" + id, id, `${id}@test.local`, bcrypt.hashSync("loadtest1234", 4)]);
    const r = await H.api("POST", "/auth/login", null, { email: `${id}@test.local`, password: "loadtest1234" });
    if (!r.body || !r.body.token) throw new Error("login: " + r.status + " " + r.text.slice(0, 200));
    return r.body.token;
  }
  const TABLES = (await H.q(`SELECT table_name AS t FROM information_schema.columns c JOIN information_schema.tables USING (table_schema,table_name)
    WHERE column_name='org_id' AND table_schema='public' AND table_type='BASE TABLE' ORDER BY 1`)).map(r => r.t)
    .filter(t => !["user_sessions", "api_call_log", "job_queue", "stored_insights"].includes(t));
  // Left out: the sign-in, the request log, the worker's clock, and the briefing a background job makes later from the gifts
  // compared here (two runs of main differ in it: people tied on an amount come in either order, and it may not be written yet).
  const ID = /\b[a-z][a-z0-9]{0,11}_[0-9a-f]{12,}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g;
  const TIME = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:?\d\d)|\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+(\+\d\d)?/g;
  const mask = (text, names = new Map()) => text.replace(ID, m => names.get(m) || "<id>").replace(TIME, "<time>").replace(/"(ms|durationMs|elapsedMs|seconds|tookMs|roundTrips|\w+_ms)":\s*[\d.]+/g, '"$1":"<ms>"');
  async function rowsOf(org) {
    const names = new Map();
    for (const d of await H.q("SELECT id,name,email,external_donor_id AS x FROM donors WHERE org_id=$1", [org])) names.set(d.id, `<donor ${d.name}|${d.email || ""}|${d.x || ""}>`);
    for (const d of await H.q("SELECT id,name FROM households WHERE org_id=$1", [org]).catch(() => [])) names.set(d.id, `<household ${d.name}>`);
    for (const d of await H.q("SELECT id,name FROM fin_funds WHERE org_id=$1", [org]).catch(() => [])) names.set(d.id, `<fund ${d.name}>`);
    for (const d of await H.q("SELECT id,donor_id,amount::text AS a,date::text AS d,external_id AS x FROM gifts WHERE org_id=$1", [org]).catch(() => [])) names.set(d.id, `<gift ${names.get(d.donor_id) || ""} ${d.a} ${d.d} ${d.x || ""}>`);
    const out = {};
    for (const t of TABLES) {
      const rows = await H.q(`SELECT * FROM "${t}" WHERE org_id=$1`, [org]);
      if (t === "events_outbox") {   // the people, not how a timer batched them (two runs of main batch them differently)
        const by = {};
        for (const r of rows) { const k = r.type + " " + JSON.stringify(r.payload); (by[k] = by[k] || []).push(...(r.donor_ids || [])); }
        if (rows.length) out[t] = Object.entries(by).map(([k, ids]) => mask(k, names) + " " + [...new Set(ids)].map(x => names.get(x) || mask(x)).sort().join(" ")).sort();
        continue;
      }
      // read with no ORDER BY (routes/sheetImport.js), so a busy table can hand the same gifts back in another order
      if (t === "imports") for (const r of rows) if (r.summary_json && Array.isArray(r.summary_json.undatedGiftIds)) r.summary_json.undatedGiftIds.sort((a, b) => String(names.get(a)).localeCompare(String(names.get(b))));
      if (rows.length) out[t] = rows.map(r => mask(JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => k !== "password_hash").sort(([a], [b]) => (a < b ? -1 : 1)))), names)).sort();
    }
    return out;
  }
  // the same first answer to every open question, on both sides
  function answer(u, body) {
    let n = 0;
    for (const q of (u.questions || []).filter(x => x.kind !== "info" && !x.optional)) {
      const first = ((q.options || [])[0] || {}).key, A = body.answers; n++;
      if (q.kind === "column") body.overrides[q.key] = "keep";
      else if (q.kind === "row") (A.rows = A.rows || {})[q.key] = first;
      else if (q.kind === "person") (A.people = A.people || {})[q.key] = first || "new";
      else if (q.kind === "dateOrder") (A.dateOrder = A.dateOrder || {})[q.key] = first;
      else if (q.kind === "useEventDate") A.useEventDate = true;
      else if (q.kind === "event") { A.eventName = A.eventName || "Made-up Dinner"; A.eventDate = "2026-03-14"; }
      else if (first) A[q.id] = first;
    }
    return n;
  }

  let i = 0;
  for (const j of jobs) {
    i++;
    if (only && !j.name.includes(only)) continue;
    const org = "org_s5_" + String(i).padStart(3, "0"), out = {};
    const read = j.files.map(f => reader(path.basename(f), j.bytes || fs.readFileSync(path.join(ROOT, f))));
    out.reader = stable(read.map(x => x.R));
    const sheets = read.length > 1 ? read.map((x, k) => ({ ...x.sheets[0], name: path.basename(j.files[k]).replace(/\.csv$/, "") })) : read[0].sheets;
    const body = { fileName: j.files.map(f => path.basename(f)).join(" + "), sheets, answers: { pledgeDue: "none" }, overrides: {}, useModel: false };
    out.reader += "\n" + stable(attempt(() => { const u = SR.understand({ fileName: body.fileName, sheets, today: TODAY, answers: body.answers }); return { u, headline: IH.previewHeadline(u), keys: SR.headerSetKey(sheets), fileHeaders: SR.fileHeaders(sheets), model: SR.tablesForModel(sheets).map(t => SR.modelPrompt(t.table)) }; }));
    const tok = await freshOrg(org);
    const previews = [];
    let u = null;
    for (let k = 0; k < 5; k++) {
      const r = await H.api("POST", "/sheet-import/understand", tok, body);
      u = r.body || {}; previews.push([r.status, u]);
      if (r.status !== 200 || u.ready || !answer(u, body)) break;
    }
    out.preview = mask(stable(previews)) + "\n" + stable(attempt(() => IH.previewHeadline(u)));
    const receipts = [];
    const sub = read[0].sub;
    if (read.length === 1 && sub && read[0].R.asWorkbook) {
      // the workbook screen's two writes (WorkbookImport.jsx), one run id
      const importId = "imp_" + crypto.randomBytes(12).toString("hex");
      const donors = sub.donors.map(({ _line, _freqMonthlyClaim, _staleChargeClaim, staleFrequency, address1, ...d }) => d);
      const a = await H.api("POST", "/donors/import-combined", tok, { donors, gifts: sub.gifts, identityResolved: true, importId });
      // What follows the first write finishes before the second: otherwise a person whose pledge comes in the second is
      // "drifting" or "excluded" by whichever the background work reaches first (on main too).
      await H.importWorkSettled(org, { timeout: 300000 });
      const b = await H.api("POST", "/donors/import-semantics", tok, { importId, pledges: sub.pledges.pledges.map(p => ({ donorExternalId: p.donorExternalId, amount: p.amount, date: p.date, externalId: p.externalId, status: p.status })),
        merges: sub.merges.map(m => ({ surviving: m.surviving, survivingEmail: m.survivingEmail || "", folded: m.folded })), fileStats: sub.fileStats });
      receipts.push(["workbook", a.status, a.body, b.status, b.body]);
    } else {
      const c = await H.api("POST", "/sheet-import/commit", tok, { ...body, fileKey: u && u.fileKey });
      receipts.push(["commit", c.status, c.body]);
    }
    const settled = await H.importWorkSettled(org, { timeout: 180000 });
    await H.drainQueue(H.q).catch(() => null);
    for (const m of await H.q("SELECT id, summary_json FROM imports WHERE org_id=$1 ORDER BY created_at", [org])) receipts.push(["stored", m.summary_json, (await H.api("GET", "/imports/" + m.id, tok)).body]);
    out.receipt = mask(stable(receipts)).split("\n").map(l => l.replace(/"(createdAt|ts)": .*/, '"$1": "<time>"')).join("\n");
    const rows = await rowsOf(org);
    out.rows = Object.entries(rows).map(([t, r]) => `== ${t} (${r.length})\n${r.join("\n")}`).join("\n");
    const sum = { name: j.name, landed: { donors: (rows.donors || []).length, gifts: (rows.gifts || []).length, pledges: (rows.pledges || []).length, imports: (rows.imports || []).length }, status: receipts[0][1], settled: !!settled };
    for (const k of ["reader", "preview", "receipt", "rows"]) sum[k] = sha(out[k]);
    fs.writeFileSync(path.join(outDir, String(i).padStart(3, "0") + ".json"), JSON.stringify(sum));
    for (const k of ["reader", "preview", "receipt", "rows"]) fs.writeFileSync(path.join(outDir, `${String(i).padStart(3, "0")}.${k}.txt`), out[k]);
    console.log(`${i}/${jobs.length} ${j.name} ${JSON.stringify(sum.landed)}`);
  }
  await H.closeDb();
}

async function main() {
  for (const k of ["main-base", "branch-base", "main-db", "branch-db"]) if (!/^(https?:\/\/|postgres(ql)?:\/\/[^@/]*@?)(localhost|127\.0\.0\.1)[:/]/.test(arg(k, ""))) throw new Error(`Refusing to run: --${k} must be localhost`);
  const work = arg("work", fs.mkdtempSync(path.join(os.tmpdir(), "split5-")));
  const run = n => new Promise((res, rej) => {
    const dir = path.join(work, n); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const log = fs.openSync(path.join(work, n + ".log"), "w");
    const c = spawn(process.execPath, ["--max-old-space-size=8192", __filename, "--side", "--tree", path.resolve(arg(n)), "--out", dir, "--seeds", arg("seeds", "60"), "--only", arg("only", "")],
      { env: { ...process.env, BASE: arg(n + "-base"), DATABASE_URL: arg(n + "-db") }, stdio: ["ignore", log, log] });
    c.on("exit", code => (code ? rej(new Error(`${n} side failed, see ${work}/${n}.log`)) : res(dir)));
  });
  const [A, B] = await Promise.all([run("main"), run("branch")]);
  const L = [], ids = fs.readdirSync(A).filter(f => f.endsWith(".json")).sort();
  const other = fs.readdirSync(B).filter(f => f.endsWith(".json")).sort();
  let bad = ids.join() === other.join() ? 0 : 1;
  const tot = { donors: 0, gifts: 0, pledges: 0, imports: 0 };
  for (const f of ids) {
    const a = JSON.parse(fs.readFileSync(path.join(A, f))), b = JSON.parse(fs.readFileSync(path.join(B, f)));
    const d = ["reader", "preview", "receipt", "rows"].filter(k => a[k] !== b[k]);
    for (const k of Object.keys(tot)) tot[k] += a.landed[k];
    L.push(`${d.length ? "DIFF " + d.join(",") : "same"}  ${a.name}  (${a.landed.donors} people, ${a.landed.gifts} gifts, ${a.landed.pledges} pledges${a.landed.imports || a.status === 200 ? "" : `, not imported: ${a.status}`})`);
    if (!d.length) continue;
    bad++;
    for (const k of d) { const x = fs.readFileSync(path.join(A, f.replace(".json", `.${k}.txt`)), "utf8").split("\n"), y = fs.readFileSync(path.join(B, f.replace(".json", `.${k}.txt`)), "utf8").split("\n");
      const at = x.findIndex((l, n) => l !== y[n]), p = String(x[at]), q = String(y[at]);
      let c = 0; while (c < p.length && p[c] === q[c]) c++;
      L.push(`    ${k} line ${at + 1}, from character ${c + 1}`, `      main:   ${p.slice(Math.max(0, c - 160), c + 160)}`, `      branch: ${q.slice(Math.max(0, c - 160), c + 160)}`); }
  }
  const head = [`SPLIT-5 import diff: ${ids.length} files, ${bad} differ.`, `Landed on each side: ${tot.donors} people, ${tot.gifts} gifts, ${tot.pledges} pledges, ${tot.imports} imports.`,
    "Compared for each file: what the reader returns, the preview, the receipt, and every row of every org table except the sign-in, the request log, the job clock and the stored_insights cache; events_outbox by its people, an import's list of undated gifts in any order.", ""];
  const text = head.concat(L).join("\n") + "\n";
  if (arg("out")) fs.writeFileSync(arg("out"), text);
  console.log(bad ? text : head.join("\n"));
  process.exit(bad ? 1 : 0);
}
(process.argv.includes("--side") ? side() : main()).catch(e => { console.error(e); process.exit(1); });
