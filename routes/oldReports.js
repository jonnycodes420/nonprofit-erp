// routes/oldReports.js · REPORTS-5. BRING YOUR OLD REPORTS WITH YOU.
//
//   POST /old-reports/read                   what Steward makes of one file: the kind of report, the system it
//                                            came from and why, the period, a preview, and whether its numbers
//                                            can be read. Writes nothing.
//   POST /old-reports/preview                what a mapping would pull in from a table already read: the totals,
//                                            their sum, and whether it matches the file's own Total line. Writes nothing.
//   POST /old-reports/batches                start one import (everything in it undoes together)
//   POST /old-reports/batches/:id/files      keep one file, and if asked, pull its numbers in as historical totals
//   POST /old-reports/batches/:id/undo       take the whole import back out: every file and every total
//   GET  /old-reports                        the past reports kept, newest first, with what was pulled in
//
// One wizard behind two doors (Reports and the Import menu) calls these. The
// file is ALWAYS kept, exactly as it came. Numbers are pulled in only from a
// table Steward can read (a CSV, an Excel sheet, or a PDF with real text), only
// as the person mapped them, and only as HISTORICAL TOTALS (oldReports.js):
// never gifts, never people. A scanned PDF is kept and said to be unreadable.
// Every write is recorded by the one audit write; nothing here writes one.
"use strict";
const express = require("express");
const F = require("../server/donors/interactionFiles");
const O = require("../server/reports/oldReports");
const R = require("../server/reports/reconcile");
const FY = require("../shared/numbers/fiscalYear");
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const { newPeople } = require("../server/core/newPerson");   // FIX-98: the one place that adds a person

const routers = { r0: express.Router() };
const ASSET_KIND = "sheetfile";   // the same kind of kept file as SHEETS-1, kept live the same way
let C = null;

// The file, decoded and checked. Returns { buffer, contentType, fileName, ext } or { error, sentence }.
function decodeFile(body) {
  const m = /^data:([^;,]*);base64,(.*)$/s.exec(String((body && body.file) || ""));
  if (!m) return { error: "no_file", sentence: "The file did not arrive. Choose it again." };
  const fileName = F.sanitizeFilename(String(body.fileName || "report"));
  const ext = ((/\.([a-z0-9]+)$/i.exec(fileName) || [])[1] || "").toLowerCase();
  const contentType = O.TYPES[ext] || F.resolveMime(m[1], fileName);
  if (!Object.values(O.TYPES).includes(contentType)) return { error: "bad_type", sentence: `Steward cannot keep that kind of file. It takes ${O.TYPES_SENTENCE}` };
  const buffer = Buffer.from(m[2], "base64");
  if (buffer.length > O.MAX_BYTES) return { error: "too_big", sentence: `${fileName} is over 25 MB. Save the pages you need as a smaller file and try again.` };
  if (contentType !== "text/csv" && !F.bytesMatchMime(buffer, contentType)) return { error: "bad_bytes", sentence: `${fileName} says it is .${ext} but its contents are not.` };
  return { buffer, contentType, fileName, ext };
}

// What Steward reads in a file: its table (from the browser for Excel, read
// here for CSV and PDF), its text, and whether there is anything to read.
async function readFile(file, body) {
  if (file.ext === "pdf") {
    let pdf;
    try { pdf = await O.readPdf(file.buffer); }
    catch { return { table: null, text: "", pages: null, scanned: false, broken: true }; }
    return { table: pdf.scanned ? null : O.tableFromLines(pdf.lines), text: pdf.text, pages: pdf.pages, scanned: pdf.scanned };
  }
  if (file.ext === "csv") {
    const t = O.parseCsv(file.buffer.toString("utf8"));
    return { table: t.headers.length ? t : null, text: "", pages: null, scanned: false };
  }
  const hs = Array.isArray(body.headers) ? body.headers.map(h => String(h ?? "").trim()).slice(0, 80) : [];
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 5000).map(r => hs.map((_, i) => String((Array.isArray(r) ? r[i] : r && r[hs[i]]) ?? "").trim())) : [];
  return { table: hs.length ? { headers: hs, rows } : null, text: String(body.sheetName || ""), pages: null, scanned: false };
}

function readableSentence(r, file) {
  if (r.broken) return `${file.fileName} could not be opened as a PDF. It can still be kept as a file.`;
  if (r.scanned) return `${file.fileName} is a scan: its pages are pictures, with no text in them. It is kept as a file, and its numbers cannot be read. Steward does not guess at numbers in a picture.`;
  if (!r.table) return `Steward found no table in ${file.fileName}. It is kept as a file, with no numbers pulled in.`;
  return `Steward can read a table of ${r.table.rows.length} ${r.table.rows.length === 1 ? "line" : "lines"} in ${file.fileName}.`;
}

function mount(ctx) {
C = ctx;
const { query, run, wrap, requireAuth, checkWriteAccess, actor } = ctx;
const app = routers.r0;

// FIX-243: the month this organization's year starts in. The guess, the preview and the save all read a fiscal year from it.
async function fiscalStart(orgId) {
  const [org] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  return FY.startMonth(org);
}

async function whoOf(req) {
  const a = actor(req);
  const [u] = await query(`SELECT name FROM users WHERE id=? AND org_id=?`, [a.id, req.user.orgId]);
  return { id: a.id, name: (u && u.name) || a.name };
}

app.post("/old-reports/read", requireAuth, wrap(async (req, res) => {
  const b = req.body || {};
  const file = decodeFile(b);
  if (file.error) return res.status(400).json(file);
  const r = await readFile(file, b);
  const guess = O.guessReport({ fileName: file.fileName, headers: r.table ? r.table.headers : [], rows: r.table ? r.table.rows : [], text: r.text, fiscalStart: await fiscalStart(req.user.orgId) });
  const wide = !!(r.table && O.isWide(r.table.headers));
  res.json({
    fileName: file.fileName, contentType: file.contentType, bytes: file.buffer.length, pages: r.pages,
    scanned: r.scanned, readable: !!r.table, sentence: readableSentence(r, file),
    kind: guess.kind, system: guess.system, systemLabel: guess.systemLabel, period: guess.period, why: guess.why,
    table: r.table ? { headers: r.table.headers, rows: r.table.rows, rowCount: r.table.rows.length } : null,
    wide, mapping: r.table ? (wide ? { wide: true, amountRow: 0 } : O.guessMapping(r.table.headers)) : null,
    kinds: O.KIND_KEYS.map(k => ({ key: k, label: O.KINDS[k].label })),
    systems: [...O.SYSTEM_KEYS.map(k => ({ key: k, label: O.SYSTEMS[k].label })), { key: "spreadsheet", label: "A spreadsheet or another system" }],
    wrote: false,
  });
}));

app.post("/old-reports/preview", requireAuth, wrap(async (req, res) => {
  const b = req.body || {};
  const t = b.table || {};
  const headers = Array.isArray(t.headers) ? t.headers.map(String).slice(0, 80) : [];
  const rows = Array.isArray(t.rows) ? t.rows.slice(0, 5000).map(r => headers.map((_, i) => String((Array.isArray(r) ? r[i] : "") ?? ""))) : [];
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const period = DAY.test(String(b.periodFrom || "")) && DAY.test(String(b.periodTo || "")) ? { from: b.periodFrom, to: b.periodTo } : null;
  const out = O.totalsFromTable({ headers, rows }, b.mapping || {}, period, await fiscalStart(req.user.orgId));
  if (!out.ok) return res.json({ ok: false, sentence: out.error, wrote: false });
  res.json({ ok: true, wrote: false, count: out.rows.length, cents: out.cents, amount: (out.cents / 100).toFixed(2),
    fileTotal: out.fileTotal, footsToFile: out.footsToFile, rows: out.rows.slice(0, 8).map(r => ({ ...r, days: FY.spanWords(r.from, r.to) })),
    // Past the eight shown, the first and last day of the rest, so a wrong year can't hide below them.
    more: out.rows.length > 8 ? { count: out.rows.length - 8,
      days: FY.spanWords(out.rows.slice(8).map(r => r.from).sort()[0], out.rows.slice(8).map(r => r.to).sort().pop()) } : null,
    setAside: out.setAside.reduce((m, x) => ({ ...m, [x.reason]: (m[x.reason] || 0) + 1 }), {}) });
}));

app.post("/old-reports/batches", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const who = await whoOf(req);
  const id = "orb_" + C.uuid().replace(/-/g, "").slice(0, 14);
  await run(`INSERT INTO old_report_batches (id, org_id, created_by, created_by_name) VALUES (?,?,?,?)`, [id, req.user.orgId, who.id, who.name]);
  res.status(201).json({ id });
}));

app.post("/old-reports/batches/:id/files", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [batch] = await query(`SELECT * FROM old_report_batches WHERE id=? AND org_id=?`, [req.params.id, orgId]);
  if (!batch) return res.status(404).json({ error: "Not found" });
  if (batch.undone_at) return res.status(409).json({ error: "undone", sentence: "That import was undone. Start a new one." });
  const [n] = await query(`SELECT COUNT(*)::int AS n FROM stored_sheets WHERE org_id=? AND batch_id=?`, [orgId, batch.id]);
  if (n.n >= O.MAX_FILES) return res.status(400).json({ error: "too_many", sentence: `One import takes up to ${O.MAX_FILES} files.` });
  const b = req.body || {};
  const file = decodeFile(b);
  if (file.error) return res.status(400).json(file);
  const kind = O.KIND_KEYS.includes(b.kind) ? b.kind : "other";
  const system = O.SYSTEM_KEYS.includes(b.system) || b.system === "spreadsheet" ? b.system : "spreadsheet";
  const systemLabel = (O.SYSTEMS[system] && O.SYSTEMS[system].label) || "a spreadsheet";
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const from = DAY.test(String(b.periodFrom || "")) ? b.periodFrom : null;
  const to = DAY.test(String(b.periodTo || "")) ? b.periodTo : null;
  if ((from && !to) || (to && !from) || (from && to && from > to)) return res.status(400).json({ error: "bad_period", sentence: "The period needs a first and a last day, in that order." });
  const r = await readFile(file, b);

  // The numbers, only when asked and only from a table Steward can read.
  let totals = null;
  if (b.pull === true) {
    if (!r.table) return res.status(400).json({ error: "unreadable", sentence: readableSentence(r, file) });
    totals = O.totalsFromTable(r.table, b.mapping || {}, from && to ? { from, to } : null, await fiscalStart(orgId));
    if (!totals.ok) return res.status(400).json({ error: "bad_mapping", sentence: totals.error });
    if (!totals.rows.length) return res.status(400).json({ error: "no_numbers", sentence: "None of the lines had an amount and a period, so there is nothing to pull in. Keep it as a file, or map other columns." });
  }

  const who = await whoOf(req);
  const asset = await C.putThemeAsset({ orgId, kind: ASSET_KIND, buffer: file.buffer, contentType: file.contentType });
  const sheetId = "sht_" + C.uuid().replace(/-/g, "").slice(0, 14);
  const title = String(b.title || "").trim().slice(0, 200) || file.fileName.replace(/\.[^.]+$/, "");
  const periodLabel = from && to ? (from.slice(5) === "01-01" && to.slice(5) === "12-31" && from.slice(0, 4) === to.slice(0, 4) ? from.slice(0, 4) : FY.spanWords(from, to)) : null;
  await run(`INSERT INTO stored_sheets (id,org_id,kind,title,period_label,file_name,content_type,bytes,asset_id,sheet_name,headers,rows,unplaced,grant_ids,
                                        batch_id,report_kind,source_system,period_from,period_to,guess_why,scanned,page_count,created_by,created_by_name,mapping)
             VALUES (?,?,'old_report',?,?,?,?,?,?,?,?::jsonb,?::jsonb,'{}'::jsonb,'[]'::jsonb,?,?,?,?,?,?,?,?,?,?,?::jsonb)`,
    [sheetId, orgId, title, periodLabel, file.fileName, file.contentType, file.buffer.length, asset.id, b.sheetName ? String(b.sheetName).slice(0, 120) : null,
     JSON.stringify(r.table ? r.table.headers : []), JSON.stringify(r.table ? r.table.rows : []),
     batch.id, kind, system, from, to, b.why ? String(b.why).slice(0, 600) : null, !!r.scanned, r.pages, who.id, who.name,
     // FIX-243: `daysRead`: kept since a fiscal year is read as one, so these days are Steward's reading or her own.
     JSON.stringify({ ...(b.mapping && typeof b.mapping === "object" ? b.mapping : O.guessMapping(r.table ? r.table.headers : [])), daysRead: "own" })]);

  if (totals) {
    // A board report's total-raised row, a giving summary and a by-fund table
    // are the org's giving for their periods; a LYBUNT list or top donors are
    // not (their amounts are what some people gave, not what the org raised).
    const givingKind = !!(O.KINDS[kind] && O.KINDS[kind].giving) || (kind === "board_report" && b.mapping && b.mapping.wide);
    for (const t of totals.rows) {
      await run(`INSERT INTO historical_totals (id,org_id,batch_id,sheet_id,report_kind,counts_as_giving,period_from,period_to,label,amount,gift_count,donor_count,source_system,file_name,created_by,created_by_name)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ["hst_" + C.uuid().replace(/-/g, "").slice(0, 14), orgId, batch.id, sheetId, kind, givingKind, t.from, t.to, t.label,
         (t.cents / 100).toFixed(2), t.gifts, t.donors, systemLabel, file.fileName, who.id, who.name]);
    }
  }
  const sum = totals ? totals.cents : 0;
  // LIVE-1 — the after-change step, with nobody: an old report's totals are
  // the organisation's history and never a person's (REPORTS-5), so this door
  // touches no one. It still calls the step, so the door map has no gaps.
  await require("../server/effects/afterChange").afterChange(orgId, [], { door: "old_reports_import", history: true });
  // RECONCILE-1: checked against Steward as it comes in, and said in one line.
  const check = r.table ? await R.checkAndStore(orgId, sheetId, who).catch(e => { console.error("[reconcile] on import", e.message); return null; }) : null;
  res.status(201).json({
    sheetId, fileName: file.fileName, kept: true, scanned: !!r.scanned,
    check: check ? { status: check.status, sentence: check.sentence, checkedAt: check.checkedAt } : null,
    totals: totals ? { count: totals.rows.length, cents: sum, amount: (sum / 100).toFixed(2), fileTotal: totals.fileTotal,
      footsToFile: totals.footsToFile, setAside: totals.setAside.map(x => x.reason) } : null,
    sentence: totals
      ? `Kept ${file.fileName}, and pulled in ${totals.rows.length} ${totals.rows.length === 1 ? "total" : "totals"} from ${systemLabel}${totals.footsToFile === true ? ", which add up to the file's own total to the cent" : ""}.`
      : `Kept ${file.fileName} under Reports${r.scanned ? ". It is a scan, so its numbers cannot be read" : ""}.`,
  });
}));

app.post("/old-reports/batches/:id/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [batch] = await query(`SELECT * FROM old_report_batches WHERE id=? AND org_id=?`, [req.params.id, orgId]);
  if (!batch) return res.status(404).json({ error: "Not found" });
  const who = await whoOf(req);
  const t = await query(`DELETE FROM historical_totals WHERE org_id=? AND batch_id=? RETURNING id`, [orgId, batch.id]);
  const s = await query(`UPDATE stored_sheets SET removed_at=NOW() WHERE org_id=? AND batch_id=? AND removed_at IS NULL RETURNING id`, [orgId, batch.id]);
  await run(`UPDATE old_report_batches SET undone_at=NOW(), undone_by=? WHERE id=? AND org_id=?`, [who.id, batch.id, orgId]);
  res.json({ ok: true, files: s.length, totals: t.length,
    sentence: `Took the import back out: ${s.length} ${s.length === 1 ? "file" : "files"} and ${t.length} ${t.length === 1 ? "total" : "totals"}.` });
}));

// Every past report kept: the old systems' and SHEETS-1's board reports alike,
// newest period first, each with the kind, the system and what was pulled in.
app.get("/old-reports", requireAuth, wrap(async (req, res) => {
  const rows = await query(
    `SELECT s.id, s.kind, s.title, s.period_label, s.period_from, s.period_to, s.file_name, s.content_type, s.bytes, s.report_kind,
            s.source_system, s.scanned, s.page_count, s.guess_why, s.batch_id, s.created_at, s.created_by_name,
            (SELECT COUNT(*)::int FROM historical_totals h WHERE h.org_id = s.org_id AND h.sheet_id = s.id) AS totals,
            (SELECT COALESCE(SUM(h.amount), 0)::text FROM historical_totals h WHERE h.org_id = s.org_id AND h.sheet_id = s.id) AS total_amount,
            (SELECT COALESCE(SUM(h.amount), 0)::text FROM historical_totals h WHERE h.org_id = s.org_id AND h.sheet_id = s.id AND h.counts_as_giving) AS giving_amount,
            c.result->>'status' AS check_status, c.result->>'sentence' AS check_sentence, c.checked_at,
            (SELECT json_agg(json_build_object('from', b.period_from, 'to', b.period_to)) FROM old_report_baselines b WHERE b.org_id = s.org_id AND b.sheet_id = s.id) AS baselines
       FROM stored_sheets s LEFT JOIN old_report_checks c ON c.sheet_id = s.id AND c.org_id = s.org_id
      WHERE s.org_id = ? AND s.kind IN ('old_report', 'board_report') AND s.removed_at IS NULL
      ORDER BY COALESCE(s.period_to, s.period_label, '') DESC, s.created_at DESC`, [req.user.orgId]);
  // FIX-243: a report that says "FY" and was saved as January to December, before a fiscal year was read as one. Its days
  // are hers to move: it is said, and nothing here changes it. Its table is read only when the organization has another year.
  const start = await fiscalStart(req.user.orgId), wrongYear = {};
  if (start > 1) {
    const kept = await query(
      `SELECT s.id, s.file_name, s.headers, s.rows, s.mapping, s.period_from, s.period_to,
              (SELECT json_agg(json_build_object('from', h.period_from, 'to', h.period_to, 'amount', h.amount::text, 'label', h.label)) FROM historical_totals h WHERE h.org_id = s.org_id AND h.sheet_id = s.id) AS kept
         FROM stored_sheets s
        WHERE s.org_id = ? AND s.kind = 'old_report' AND s.removed_at IS NULL AND s.mapping->>'daysRead' IS NULL
          AND (RIGHT(COALESCE(s.period_from, ''), 5) = '01-01' OR EXISTS (SELECT 1 FROM historical_totals h WHERE h.org_id = s.org_id AND h.sheet_id = s.id AND RIGHT(h.period_from, 5) = '01-01'))
          AND (s.file_name ~* 'fy|fiscal' OR s.headers::text ~* 'fy|fiscal' OR s.rows::text ~* '"\\s*(fy|fiscal)')`, [req.user.orgId]);
    for (const s of kept) {
      const y = O.fiscalSavedAsCalendar({ fileName: s.file_name, headers: s.headers || [], rows: s.rows || [], mapping: s.mapping,
        totals: s.kept, period: s.period_from && s.period_to ? { from: s.period_from, to: s.period_to } : null }, start);
      const and = l => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}` : String(l[0]));
      // The year it was saved as is said when it isn't the one the file names ("FY2023-24" was kept as 2023).
      if (y.says.length) wrongYear[s.id] = `This says ${and(y.says.map(v => `FY${v}`))} and was saved as January to December${y.says.join() === y.saved.join() ? "" : ` ${and(y.saved)}`}. Take it out and bring it in again to put it in your fiscal year.`;
    }
  }
  res.json({ reports: rows.map(r => ({
    savedAsCalendar: wrongYear[r.id] || null,
    id: r.id, kind: r.kind, title: r.title, periodLabel: r.period_label, periodFrom: r.period_from, periodTo: r.period_to,
    // The year it covers; with no period given, the year in its title or file name.
    year: ([r.period_to, r.period_label, r.title, r.file_name].map(v => String(v || "").match(/(?:^|[^0-9])((?:19|20)\d{2})(?![0-9])/)).find(Boolean) || [])[1] || null,
    fileName: r.file_name, contentType: r.content_type, bytes: r.bytes,
    reportKind: r.report_kind || (r.kind === "board_report" ? "board_report" : "other"),
    reportKindLabel: (O.KINDS[r.report_kind || (r.kind === "board_report" ? "board_report" : "other")] || O.KINDS.other).label,
    system: r.source_system ? ((O.SYSTEMS[r.source_system] || {}).label || "A spreadsheet") : (r.kind === "board_report" ? "A spreadsheet" : null),
    scanned: !!r.scanned, pages: r.page_count, why: r.guess_why, batchId: r.batch_id, createdAt: r.created_at, createdByName: r.created_by_name || "",
    totals: r.totals, totalAmount: Number(r.total_amount), givingAmount: Number(r.giving_amount),
    check: r.check_status ? { status: r.check_status, sentence: r.check_sentence, checkedAt: r.checked_at } : null,
    baselines: r.baselines || [],
    source: r.totals ? { key: "historical-totals", params: { from: "1900-01-01", to: "2999-12-31", sheet: r.id } } : null,
  })), typesSentence: O.TYPES_SENTENCE });
}));

// ── RECONCILE-1 · CHECKED AGAINST STEWARD ──────────────────────────────
//   GET  /old-reports/:id/check              the latest check (run once if it never was)
//   POST /old-reports/:id/check              check it again now
//   POST /old-reports/:id/add-person         add one person the report names and Steward has no record of
//   POST /old-reports/:id/add-person/undo    take that person back out (only one this added, with nothing since)
//   POST /old-reports/fund-map               map a report's fund to one of yours ({label, fundId}; fundId null removes)
//   POST /old-reports/baseline               use a report as the total for a period ({from, to, sheetId}; null clears)
// None of these creates a gift. Each write is recorded by the one audit write.
async function sheetOf(req, res) {
  const [s] = await query(`SELECT id, title, file_name, period_from, period_to FROM stored_sheets WHERE id=? AND org_id=? AND kind='old_report' AND removed_at IS NULL`, [req.params.id, req.user.orgId]);
  if (!s) { res.status(404).json({ error: "Not found" }); return null; }
  return s;
}
const checkOut = c => c && { ...c, checkable: R.CHECKABLE, notCheckable: R.NOT_CHECKABLE };

app.get("/old-reports/:id/check", requireAuth, wrap(async (req, res) => {
  const s = await sheetOf(req, res); if (!s) return;
  const have = await R.stored(req.user.orgId, s.id);
  // A report brought in before checks existed is checked on first look, and
  // the answer is shown, not kept: a GET writes nothing. "Check again" keeps it.
  res.json({ check: checkOut(have || { ...(await R.checkSheet(req.user.orgId, s.id)), checkedAt: null }) });
}));

app.post("/old-reports/:id/check", requireAuth, wrap(async (req, res) => {
  const s = await sheetOf(req, res); if (!s) return;
  res.json({ check: checkOut(await R.checkAndStore(req.user.orgId, s.id, await whoOf(req))) });
}));

app.post("/old-reports/:id/add-person", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const s = await sheetOf(req, res); if (!s) return;
  const name = String((req.body || {}).name || "").trim().slice(0, 200);
  const email = String((req.body || {}).email || "").trim().toLowerCase().slice(0, 254);
  if (!name && !email) return res.status(400).json({ error: "no_name", sentence: "Say who to add: a name or an email." });
  // Not twice: the same email, or the same whole name with no email to tell them apart.
  const [dup] = await query(`SELECT id, name FROM donors WHERE org_id=? AND deleted_at IS NULL AND erased_at IS NULL AND ((?::text <> '' AND LOWER(email) = ?) OR (?::text = '' AND LOWER(TRIM(name)) = LOWER(?)))`,
    [orgId, email, email, email, name]);
  if (dup) return res.status(409).json({ error: "already_here", donorId: dup.id, sentence: `${dup.name} is already in Steward.` });
  const who = await whoOf(req);
  const id = newId("d");
  await newPeople(run, { orgId, who, door: "old_report", people: [{
    id, name: name || email, email, status: "new", stage: "prospect", total_giving: 0, gift_count: 0,
    notes: `Added from ${s.file_name}, an old report that names them.`, assigned_to: who.id, assigned_to_name: who.name, person_types: ["donor"] }] });
  await require("../server/effects/afterChange").afterChange(orgId, [id], { door: "old_reports_import", history: true, recalc: false });
  const check = await R.checkAndStore(orgId, s.id, who);
  res.status(201).json({ donorId: id, name: name || email, sentence: `Added ${name || email} to Steward. No gift was made from the report.`, check: checkOut(check) });
}));

app.post("/old-reports/:id/add-person/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const s = await sheetOf(req, res); if (!s) return;
  const donorId = String((req.body || {}).donorId || "");
  const [d] = await query(`SELECT id, name FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL AND notes = ?
                             AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = donors.org_id AND g.donor_id = donors.id)`,
    [donorId, orgId, `Added from ${s.file_name}, an old report that names them.`]);
  if (!d) return res.status(409).json({ error: "cannot_undo", sentence: "That person has gifts now, or was not added from this report, so they stay." });
  await run(`UPDATE donors SET deleted_at = NOW() WHERE id=? AND org_id=?`, [d.id, orgId]);
  const check = await R.checkAndStore(orgId, s.id, await whoOf(req));
  res.json({ ok: true, sentence: `Took ${d.name} back out.`, check: checkOut(check) });
}));

app.post("/old-reports/fund-map", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const label = String((req.body || {}).label || "").trim().slice(0, 200);
  const fundId = await require("../server/core/keptFund").keptFund(query, orgId, (req.body || {}).fundId ? String(req.body.fundId) : null);   // FIX-170
  const key = R.nameKey(label);
  if (!key) return res.status(400).json({ error: "no_label", sentence: "Say which fund on the report." });
  if (fundId) {
    const [f] = await query(`SELECT id FROM fin_funds WHERE id=? AND org_id=?`, [fundId, orgId]);
    if (!f) return res.status(404).json({ error: "no_fund", sentence: "That fund is not one of yours." });
  }
  const [prev] = await query(`SELECT fund_id FROM old_report_fund_maps WHERE org_id=? AND label_key=?`, [orgId, key]);
  const who = await whoOf(req);
  if (fundId) await run(`INSERT INTO old_report_fund_maps (id,org_id,label_key,label,fund_id,created_by,created_by_name) VALUES (?,?,?,?,?,?,?)
                         ON CONFLICT (org_id, label_key) DO UPDATE SET fund_id = EXCLUDED.fund_id, created_by = EXCLUDED.created_by, created_by_name = EXCLUDED.created_by_name`,
    ["orfm_" + C.uuid().replace(/-/g, "").slice(0, 14), orgId, key, label, fundId, who.id, who.name]);
  else await run(`DELETE FROM old_report_fund_maps WHERE org_id=? AND label_key=?`, [orgId, key]);
  await R.recheckOrg(orgId);
  res.json({ ok: true, previousFundId: prev ? prev.fund_id : null,
    sentence: fundId ? `${label} on your old reports now reads as one of your funds. No gift moved.` : `${label} is no longer mapped.` });
}));

app.post("/old-reports/baseline", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const b = req.body || {};
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  if (!DAY.test(String(b.from || "")) || !DAY.test(String(b.to || ""))) return res.status(400).json({ error: "bad_period", sentence: "The period needs a first and a last day." });
  const [prev] = await query(`SELECT sheet_id FROM old_report_baselines WHERE org_id=? AND period_from=? AND period_to=?`, [orgId, b.from, b.to]);
  const who = await whoOf(req);
  if (b.sheetId) {
    const [h] = await query(`SELECT 1 FROM historical_totals WHERE org_id=? AND sheet_id=? AND counts_as_giving AND period_from >= ? AND period_to <= ?
      AND NOT EXISTS (SELECT 1 FROM stored_sheets s WHERE s.id = historical_totals.sheet_id AND s.org_id = historical_totals.org_id AND s.removed_at IS NOT NULL) LIMIT 1`, [orgId, String(b.sheetId), b.from, b.to]);
    if (!h) return res.status(400).json({ error: "no_total", sentence: "That report has no total raised for that period." });
    await run(`INSERT INTO old_report_baselines (org_id,period_from,period_to,sheet_id,created_by,created_by_name) VALUES (?,?,?,?,?,?)
               ON CONFLICT (org_id, period_from, period_to) DO UPDATE SET sheet_id = EXCLUDED.sheet_id, created_by = EXCLUDED.created_by, created_by_name = EXCLUDED.created_by_name, created_at = NOW()`,
      [orgId, b.from, b.to, String(b.sheetId), who.id, who.name]);
  } else await run(`DELETE FROM old_report_baselines WHERE org_id=? AND period_from=? AND period_to=?`, [orgId, b.from, b.to]);
  res.json({ ok: true, previousSheetId: prev ? prev.sheet_id : null,
    sentence: b.sheetId ? "Goals and the giving summary now compare against this report's total for that year, labelled as from your old system, while Steward has no gifts for it." : "Steward no longer uses an old report as that year's total." });
}));
}

module.exports = { routers, mount };
